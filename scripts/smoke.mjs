// One browser test of the path every new user takes, against the built web
// app, the API and the worker (architecture 08 § Smoke):
//
//   pnpm test:smoke
//
// It needs a PostgreSQL to reach (`pnpm db:up`, or CI's service) and nothing
// else running, and does, in order:
//
// 1. takes a lock on the database server, so two runs on one machine go one
//    after the other rather than building over each other;
// 2. picks a free port each for the web app, the API and the worker's health
//    listener, from fixed bases so the build below stays in Turborepo's cache
//    from one run to the next;
// 3. builds the API and the web app for those ports — `NEXT_PUBLIC_*` is
//    inlined when the web app is built, so the ports come first;
// 4. installs headless Chromium when it is missing;
// 5. creates and migrates a database of its own beside the configured one,
//    with a login that has the runtime role's privileges and no more, as the
//    e2e suites do (`apps/api/test/setup/global-setup.ts`);
// 6. starts the three services as they run in production — `dist/main.js`,
//    `dist/worker.js` and the web app's standalone server — with only the
//    environment written here, and waits until each answers;
// 7. runs the one Playwright spec in `apps/smoke`;
// 8. always stops what it started and drops the database, whatever happened
//    above, and exits with the spec's exit code.
//
// The services' output stays in `apps/smoke/run/*.log` and a failure's
// Playwright trace in `apps/smoke/test-results/`; CI uploads both.
//
// The pure parts are exported for `smoke.test.mjs`.
import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { fileURLToPath, pathToFileURL } from "node:url"
import { parseEnv } from "node:util"

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)))
const SELF = fileURLToPath(import.meta.url)

const API = join(ROOT, "apps/api")
const WEB = join(ROOT, "apps/web")
const SMOKE = join(ROOT, "apps/smoke")

/** The run's working directory: the services' logs and the spec's handoff. */
const RUN = join(SMOKE, "run")
/** What `apps/smoke/src/services.ts` reads: where the spec finds the run. */
const HANDOFF = join(RUN, "services.json")

/**
 * Where each service's port is looked for, first free from here up. Fixed
 * rather than random: the web build is keyed on the origins it inlines, so
 * the same ports are a cache hit. Clear of 3000 and 4000, where `pnpm dev`
 * may be running.
 */
export const PORT_BASES = { web: 3100, api: 4100, worker: 4200 }

/** Held on the database server for the whole run. */
export const SMOKE_LOCK = "acme:smoke-run"

/** The API's and the worker's liveness route (`apps/api/src/health`). */
const HEALTH_PATH = "/api/v1/health"

/** How long a service may take to answer once started. */
const START_TIMEOUT_MS = 60_000

// --- Environment ------------------------------------------------------------

/**
 * Every variable either app reads, which is exactly `globalEnv` in
 * `turbo.json` (ADR-007). `CI` and `NO_COLOR` are the tools' own and stay.
 */
export function appEnvNames(turboConfig) {
  return turboConfig.globalEnv.filter(
    (name) => name !== "CI" && name !== "NO_COLOR"
  )
}

/**
 * The shell's environment with every app variable taken out, so a service
 * here runs on what this script gives it and nothing a developer's shell or
 * CI's workflow `env` happened to export.
 */
export function withoutAppEnv(env, names) {
  const kept = { ...env }
  for (const name of names) delete kept[name]
  return kept
}

/** The three origins, on `localhost` so the session cookie is one host's. */
export function originsOf(ports) {
  return {
    web: `http://localhost:${ports.web}`,
    api: `http://localhost:${ports.api}`,
    worker: `http://localhost:${ports.worker}`,
  }
}

/** What the web build inlines, and so what its cache entry is keyed on. */
export function buildEnv(base, origins) {
  return {
    ...base,
    NEXT_PUBLIC_API_URL: origins.api,
    NEXT_PUBLIC_SITE_URL: origins.web,
    // Set and blank, so a local `.env.local` cannot turn the same-origin
    // proxy on: the browser talks to the API directly here, as in `pnpm dev`.
    API_INTERNAL_URL: "",
  }
}

/**
 * Each service's whole configuration.
 *
 * The API and the worker run their production entrypoints with
 * `NODE_ENV=development`, for one reason: with `RESEND_API_KEY` unset the
 * worker logs each mail instead of sending it, and only in development does
 * that line carry the mail's link (`mail-worker.module.ts`), which is how the
 * spec verifies its sign-up. Nothing is sent, and no route is added for it.
 * The web app runs its production build.
 */
export function serviceEnv(base, { origins, ports, databaseUrl }) {
  const backend = {
    ...base,
    NODE_ENV: "development",
    DATABASE_URL: databaseUrl,
    CORS_ORIGIN: origins.web,
    APP_URL: origins.web,
    API_URL: origins.api,
  }
  return {
    api: { ...backend, PORT: String(ports.api) },
    worker: { ...backend, PORT: String(ports.worker) },
    web: {
      ...buildEnv(base, origins),
      NODE_ENV: "production",
      PORT: String(ports.web),
      // The standalone server binds every interface without it.
      HOSTNAME: "localhost",
    },
  }
}

// --- Database ---------------------------------------------------------------

const DATABASE_NAME = /^[a-z_][a-z0-9_]{0,40}$/

/** `acme_smoke` and its login `acme_smoke_runtime`, for the database `acme`. */
export function smokeNames(server) {
  const base = decodeURIComponent(server.pathname.replace(/^\//, ""))
  if (!DATABASE_NAME.test(base)) {
    throw new Error(
      `The configured database ("${base}") must be lowercase letters, digits and underscores to name the smoke database after it.`
    )
  }
  return { database: `${base}_smoke`, login: `${base}_smoke_runtime` }
}

/** The same server, another database, and another login when one is given. */
export function onDatabase(server, name, login) {
  const url = new URL(server)
  url.pathname = `/${name}`
  if (login) {
    url.username = login.user
    url.password = login.password
  }
  return url.toString()
}

/**
 * The owner's connection to the server the run uses: from the environment
 * (CI), else from `apps/api`'s env file, as the e2e setup reads it. Its
 * database is only where this connects to make another; nothing writes to it.
 */
function ownerUrl() {
  const fromEnvironment =
    process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_URL
  if (fromEnvironment) return new URL(fromEnvironment)
  for (const file of [".env.local", ".env"]) {
    const path = join(API, file)
    if (!existsSync(path)) continue
    const config = parseEnv(readFileSync(path, "utf8"))
    const value = config.DATABASE_MIGRATION_URL ?? config.DATABASE_URL
    if (value) return new URL(value)
  }
  throw new Error(
    "No database to run against: start PostgreSQL (pnpm db:up) and create apps/api/.env (pnpm env:init), or export DATABASE_MIGRATION_URL."
  )
}

/** Names come from `smokeNames`, already held to `[a-z0-9_]`. */
const quoted = (name) => `"${name}"`

// --- Processes --------------------------------------------------------------

/** A package's command-line entry, run with this Node: no shell, no shim. */
function binOf(from, name) {
  const require = createRequire(join(from, "package.json"))
  const manifestPath = require.resolve(`${name}/package.json`)
  const { bin } = JSON.parse(readFileSync(manifestPath, "utf8"))
  return join(dirname(manifestPath), typeof bin === "string" ? bin : bin[name])
}

/** The services this run started, in the order they came up. */
const started = []
/** The step in the foreground, ended when the run is interrupted. */
let foreground
let interrupted

/** Runs one step to its end with the terminal's output; resolves its exit code. */
function run(args, { cwd = ROOT, env = process.env, logFile } = {}) {
  return new Promise((settle, fail) => {
    const out = logFile ? openSync(logFile, "w") : "inherit"
    const child = spawn(process.execPath, args, {
      cwd,
      env,
      stdio: ["ignore", out, out],
      windowsHide: true,
    })
    if (logFile) closeSync(out)
    foreground = child
    child.once("error", fail)
    child.once("exit", (code, signal) => {
      foreground = undefined
      settle(code ?? (signal ? 1 : 0))
    })
  })
}

async function step(args, options, what) {
  const code = await run(args, options)
  if (interrupted) throw new Error(`interrupted (${interrupted})`)
  if (code !== 0) {
    if (options?.logFile) process.stderr.write(tail(options.logFile))
    throw new Error(`${what} failed (exit ${code})`)
  }
}

/** Starts a service with its output in a file the spec and CI can read. */
function start(name, entry, { cwd, env }) {
  const log = join(RUN, `${name}.log`)
  const out = openSync(log, "w")
  const child = spawn(process.execPath, [entry], {
    cwd,
    env,
    stdio: ["ignore", out, out],
    windowsHide: true,
  })
  closeSync(out)
  const service = { name, child, log }
  started.push(service)
  return service
}

const running = (child) => child.exitCode === null && child.signalCode === null

/** Ends a service: asked first, and killed if it has not gone in five seconds. */
async function stop({ child }) {
  if (!running(child)) return
  const gone = new Promise((settle) => child.once("exit", settle))
  child.kill()
  const hard = setTimeout(() => child.kill("SIGKILL"), 5_000)
  await gone
  clearTimeout(hard)
}

function tail(file, lines = 40) {
  if (!existsSync(file)) return ""
  const text = readFileSync(file, "utf8").trimEnd().split("\n")
  return `--- ${file} (last ${Math.min(lines, text.length)} lines)\n${text.slice(-lines).join("\n")}\n`
}

/** Waits until a service answers `url`, or says why it never will. */
async function answers(service, url) {
  const deadline = Date.now() + START_TIMEOUT_MS
  for (;;) {
    if (interrupted) throw new Error(`interrupted (${interrupted})`)
    if (!running(service.child)) {
      process.stderr.write(tail(service.log))
      throw new Error(`the ${service.name} stopped before it answered`)
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2_000) })
      if (response.ok) return
    } catch {
      /* Not listening yet. */
    }
    if (Date.now() > deadline) {
      process.stderr.write(tail(service.log))
      throw new Error(
        `the ${service.name} did not answer ${url} within ${START_TIMEOUT_MS / 1000} s`
      )
    }
    await sleep(150)
  }
}

// --- The run ----------------------------------------------------------------

const say = (line) => console.log(`[smoke] ${line}`)

/** Seconds since `from`, to a tenth. */
const secondsSince = (from) => Math.round((performance.now() - from) / 100) / 10

/** Runs `work` and reports how long it took, in the same words every run. */
async function timed(what, work) {
  const from = performance.now()
  const result = await work()
  say(`${what.padEnd(10)} ${secondsSince(from)} s`)
  return result
}

async function main() {
  const from = performance.now()
  const turboConfig = JSON.parse(readFileSync(join(ROOT, "turbo.json"), "utf8"))
  const base = withoutAppEnv(process.env, appEnvNames(turboConfig))

  rmSync(RUN, { recursive: true, force: true })
  mkdirSync(RUN, { recursive: true })

  const owner = ownerUrl()
  const names = smokeNames(owner)
  const { Client } = createRequire(join(API, "package.json"))("pg")
  const admin = new Client({ connectionString: owner.toString() })
  try {
    await admin.connect()
  } catch (error) {
    throw new Error(
      `PostgreSQL does not answer on ${owner.host} (${error instanceof Error ? error.message : error}): start it with pnpm db:up.`
    )
  }

  // A connection lost while idle is reported by the query that next needs
  // it, not thrown from nowhere.
  admin.on("error", () => {})

  let exitCode = 1
  try {
    // Released when `admin` disconnects, a killed run's included.
    const free = await admin.query(
      "select pg_try_advisory_lock(hashtext($1)) as taken",
      [SMOKE_LOCK]
    )
    if (!free.rows[0].taken) {
      say("another smoke run holds this database server: waiting for it")
      await admin.query("select pg_advisory_lock(hashtext($1))", [SMOKE_LOCK])
    }

    const { freePort } = await import("./init-project.mjs")
    const ports = {
      web: await freePort(PORT_BASES.web),
      api: await freePort(PORT_BASES.api),
      worker: await freePort(PORT_BASES.worker),
    }
    const origins = originsOf(ports)
    say(`web ${origins.web}, API ${origins.api}, worker :${ports.worker}`)

    await timed("build", () =>
      step(
        [
          binOf(ROOT, "turbo"),
          "build",
          "--filter=api",
          "--filter=web",
          "--ui=stream",
          "--output-logs=new-only",
        ],
        { env: buildEnv(base, origins) },
        "the build"
      )
    )

    const playwright = binOf(SMOKE, "playwright")
    // Headless Chromium alone, and nothing else touched: without the switch,
    // Playwright's installer also deletes the browser builds of other
    // versions it finds in the machine's shared cache.
    await timed("browser", () =>
      step(
        [playwright, "install", "--only-shell", "chromium"],
        {
          cwd: SMOKE,
          env: { ...process.env, PLAYWRIGHT_SKIP_BROWSER_GC: "1" },
        },
        "installing headless Chromium"
      )
    )

    const databaseUrl = await timed("database", async () => {
      const { databaseConfig } = await import(
        pathToFileURL(join(API, "dist/database/database.config.js")).href
      )
      // `with (force)` ends whatever a killed run left connected to it.
      await admin.query(
        `drop database if exists ${quoted(names.database)} with (force)`
      )
      await admin.query(`create database ${quoted(names.database)}`)
      // The production migration step, as the owner. It runs in the run's
      // directory, where there is no env file for it to pick up.
      await step(
        [join(API, "dist/database/migrate.js")],
        {
          cwd: RUN,
          env: {
            ...base,
            DATABASE_MIGRATION_URL: onDatabase(owner, names.database),
          },
          logFile: join(RUN, "migrate.log"),
        },
        "the migration"
      )
      // A login of the run's own with the runtime role's privileges and no
      // more: the services refuse to boot as the owner (ADR-005).
      const password = randomBytes(32).toString("hex")
      await admin.query(
        `do $$ begin if not exists (select 1 from pg_roles where rolname = '${names.login}') then create role ${quoted(names.login)} login nosuperuser nocreatedb nocreaterole nobypassrls; end if; end $$`
      )
      await admin.query(
        `grant ${quoted(databaseConfig.runtimeRole)} to ${quoted(names.login)}`
      )
      await admin.query(
        `alter role ${quoted(names.login)} password '${password}'`
      )
      return onDatabase(owner, names.database, { user: names.login, password })
    })

    const worker = await timed("services", async () => {
      const env = serviceEnv(base, { origins, ports, databaseUrl })
      // The standalone server serves these two only from beside itself, where
      // the web image's `runner` stage copies them too.
      const standalone = join(WEB, ".next/standalone/apps/web")
      for (const [source, target] of [
        [join(WEB, ".next/static"), join(standalone, ".next/static")],
        [join(WEB, "public"), join(standalone, "public")],
      ]) {
        rmSync(target, { recursive: true, force: true })
        cpSync(source, target, { recursive: true })
      }

      const api = start("api", join(API, "dist/main.js"), {
        cwd: RUN,
        env: env.api,
      })
      const worker = start("worker", join(API, "dist/worker.js"), {
        cwd: RUN,
        env: env.worker,
      })
      const web = start("web", join(standalone, "server.js"), {
        cwd: standalone,
        env: env.web,
      })
      await Promise.all([
        answers(api, `${origins.api}${HEALTH_PATH}`),
        answers(worker, `${origins.worker}${HEALTH_PATH}`),
        answers(web, origins.web),
      ])
      return worker
    })

    writeFileSync(
      HANDOFF,
      `${JSON.stringify({ webUrl: origins.web, workerLog: worker.log }, null, 2)}\n`
    )
    exitCode = await timed("spec", () =>
      run([playwright, "test"], { cwd: SMOKE })
    )
    if (exitCode !== 0) {
      say(
        "failed: the trace is in apps/smoke/test-results (pnpm --filter smoke exec playwright show-trace <trace.zip>), the services' output in apps/smoke/run"
      )
    }
  } finally {
    await timed("cleanup", async () => {
      await Promise.all(started.map(stop))
      rmSync(HANDOFF, { force: true })
      try {
        await admin.query(
          `drop database if exists ${quoted(names.database)} with (force)`
        )
        await admin.query(`drop role if exists ${quoted(names.login)}`)
      } finally {
        await admin.end()
      }
    })
  }
  say(`${exitCode === 0 ? "passed" : "failed"} in ${secondsSince(from)} s`)
  return interrupted ? 130 : exitCode
}

if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      interrupted = signal
      foreground?.kill()
    })
  }
  // The last resort, for an exit no `finally` saw: nothing started here
  // outlives the run.
  process.on("exit", () => {
    for (const { child } of started) if (running(child)) child.kill()
  })
  main().then(
    (code) => {
      process.exitCode = code
    },
    (error) => {
      console.error(
        `[smoke] ${error instanceof Error ? error.message : String(error)}`
      )
      process.exitCode = interrupted ? 130 : 1
    }
  )
}
