// One command from a fresh clone to a project that runs:
//
//   node scripts/bootstrap.mjs --name "Northwind" --brand "#e11d48"
//
// (`pnpm bootstrap` once pnpm is on the path.) It needs nothing installed but
// Node and Docker, and does, in order, what the README otherwise lists by
// hand:
//
// 1. checks the machine before it writes anything: Node 24, pnpm — enabling
//    Corepack when it is missing — and a running Docker;
// 2. turns the template into the project (`init-project.mjs`: the rename,
//    the PostgreSQL port, the brand, the env files, the install) — or, on a
//    project that is already initialised, creates any missing env file and
//    installs; then adds the optional features `--with` names
//    (`add-module.mjs`, ADR-013), each with its migration;
// 3. gives the web app and the API a free port each, in the two local env
//    files, when this run created them: the project starts beside whatever
//    else the machine runs, and the origins the API trusts are the ones the
//    browser is on;
// 4. starts PostgreSQL, applies the migrations, sets the runtime role's
//    password and adds the sample workspace.
//
// Every step is safe to repeat, so a run that stops — Docker was not
// started, a download failed — is fixed and run again with the same command.
// `--dry-run` prints the steps and runs none. A coding agent has no terminal
// to answer a question in, so without one a missing value takes its default
// and only the name is required.
//
// The pure parts are exported for `bootstrap.test.mjs`.
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { MODULE_NAME, moduleNames } from "./add-module.mjs"
import { sitePort } from "./web-dev.mjs"

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)))
const SELF = fileURLToPath(import.meta.url)

/** The two local env files `init-env.mjs` creates. */
const API_ENV = join(ROOT, "apps/api/.env")
const WEB_ENV = join(ROOT, "apps/web/.env.local")

/** Where the product's name lives, and so where the placeholder shows. */
const APP_CONSTANTS = join(ROOT, "packages/shared/src/constants/app.ts")

/** The Node this repository runs on (`.nvmrc`, `engines`). */
export const NODE_MAJOR = 24

/** The API's port when its env file names none (`config/env.ts`). */
export const DEFAULT_API_PORT = 4000

const USAGE = `Usage: node scripts/bootstrap.mjs [options]

Sets a fresh clone up to run: install, rename, env files, free ports,
PostgreSQL, migrations and the sample workspace. Safe to run again.

  --name <name>      the product's name ("Northwind"); asked for in a terminal
  --slug <slug>      one lowercase word; defaults to the name's
  --brand <#rrggbb>  the brand colour; defaults to the template's
  --keep-name        leave the placeholder: for work on the template itself
  --with <modules>   optional features to add, comma-separated ("uploads");
                     pnpm add:module --list names them
  --yes, -y          take the default for anything not given
  --web-port <port>  the web app's local port (default: first free from 3000)
  --api-port <port>  the API's local port (default: first free from 4000)
  --db-port <port>   PostgreSQL's local port, set once with the rename
  --skip-db          leave the database alone (bring your own PostgreSQL 18)
  --no-seed          do not add the sample workspace
  --dry-run          print the steps and run none
  --help, -h         this text`

// --- Arguments -------------------------------------------------------------

const VALUE_FLAGS = {
  "--name": "name",
  "--slug": "slug",
  "--brand": "brand",
  "--web-port": "webPort",
  "--api-port": "apiPort",
  "--db-port": "dbPort",
  "--with": "with",
}

const SWITCHES = {
  "--keep-name": "keepName",
  "--yes": "yes",
  "-y": "yes",
  "--skip-db": "skipDb",
  "--no-seed": "noSeed",
  "--dry-run": "dryRun",
  "--help": "help",
  "-h": "help",
}

const PORT_ARGS = ["webPort", "apiPort", "dbPort"]

/** The command line as options, refused whole on anything it cannot mean. */
export function argsOf(argv) {
  const args = {
    keepName: false,
    yes: false,
    skipDb: false,
    noSeed: false,
    dryRun: false,
    help: false,
  }
  for (let at = 0; at < argv.length; at += 1) {
    const flag = argv[at]
    if (Object.hasOwn(SWITCHES, flag)) args[SWITCHES[flag]] = true
    else if (Object.hasOwn(VALUE_FLAGS, flag)) {
      const value = argv[(at += 1)]
      if (value === undefined || value.startsWith("--"))
        throw new Error(`${flag} needs a value`)
      args[VALUE_FLAGS[flag]] = value
    } else throw new Error(`unknown option ${flag}`)
  }
  for (const key of PORT_ARGS) {
    if (args[key] === undefined) continue
    const port = Number(args[key])
    if (!Number.isInteger(port) || port < 1024 || port > 65535)
      throw new Error(`bad port ${args[key]}: a whole number from 1024 up`)
    args[key] = port
  }
  if (args.with !== undefined) {
    // One list, in the order asked for, each module once.
    const modules = [
      ...new Set(
        args.with
          .split(",")
          .map((name) => name.trim())
          .filter(Boolean)
      ),
    ]
    delete args.with
    if (modules.length === 0)
      throw new Error("--with needs the modules to add, comma-separated")
    const bad = modules.find((name) => !MODULE_NAME.test(name))
    if (bad) throw new Error(`--with: "${bad}" is not a module's name`)
    args.modules = modules
  }
  if (args.keepName && (args.name || args.slug || args.brand))
    throw new Error(
      "--keep-name leaves the template's name, so it takes no --name, --slug or --brand"
    )
  return args
}

// --- The plan --------------------------------------------------------------

/**
 * Why this run cannot go ahead as asked, or null. `state.placeholder` is
 * whether the template still carries its placeholder name; `state.tty`
 * whether there is a terminal to ask a question in; `state.modules` the
 * modules there are to add. A module that does not exist is refused here,
 * before the first step, not after the rename.
 */
export function problemOf(args, state) {
  const available = state.modules ?? []
  const missing = (args.modules ?? []).find((name) => !available.includes(name))
  if (missing)
    return `--with: there is no module "${missing}". Available: ${available.join(", ") || "none yet"}.`
  const mustName = state.placeholder && !args.keepName
  if (mustName && !args.name && !args.yes && !state.tty)
    return 'Pass --name "Your Product" to name the project (or --yes for the default name, or --keep-name to work on the template itself): there is no terminal to ask in.'
  return null
}

/** What each step does, in the words the run prints. */
export const STEPS = {
  rename: "Name the project, set its brand and ports, install",
  env: "Create any missing local env file",
  install: "Install dependencies",
  format: "Format the renamed files",
  modules: "Add the modules asked for",
  ports: "Give the web app and the API their local ports",
  "db:up": "Start PostgreSQL",
  "db:migrate": "Apply the migrations",
  "db:runtime": "Set the runtime role's password",
  "db:seed": "Add the sample workspace",
}

/**
 * The steps of this run, in order. The rename installs and writes the env
 * files itself, so it stands in for both on a template; a project already
 * named keeps its name, whatever the flags say, which is what lets a stopped
 * run be repeated with the same command. A rename whose install failed left
 * its files unformatted (`state.unfinished`): the next run formats them, or
 * the first commit would fail the format check. The modules `--with` names are
 * added next — after the rename, so their files carry the project's names,
 * and before the migrations are applied, so theirs are among them. A module
 * already there is left as it is.
 */
export function stepsFor(args, state) {
  const steps =
    state.placeholder && !args.keepName
      ? ["rename"]
      : state.unfinished
        ? ["env", "install", "format"]
        : ["env", "install"]
  if (args.modules?.length) steps.push("modules")
  steps.push("ports")
  if (!args.skipDb) {
    steps.push("db:up", "db:migrate", "db:runtime")
    if (!args.noSeed) steps.push("db:seed")
  }
  return steps
}

/** `init-project.mjs`'s arguments for this run. */
export function renameArgs(args, state) {
  const out = []
  if (args.name) out.push("--name", args.name)
  if (args.slug) out.push("--slug", args.slug)
  if (args.brand) out.push("--brand", args.brand)
  if (args.dbPort) out.push("--port", String(args.dbPort))
  // Without a terminal a question would wait for ever: take the defaults.
  if (args.yes || !state.tty) out.push("--yes")
  return out
}

// --- Ports -----------------------------------------------------------------

/**
 * The local ports the two env files name: the API's `PORT`, and the port of
 * the web's own origin, read the way the dev server reads it.
 */
export function portsOf(apiEnv, webEnv) {
  const api = /^PORT=(\d+)[ \t]*\r?$/m.exec(apiEnv)?.[1]
  return {
    api: api ? Number(api) : DEFAULT_API_PORT,
    web: sitePort(webEnv),
  }
}

/**
 * An env file's text with each local port in `moves` (`{ from: to }`) moved,
 * in every `localhost:<port>` and in the API's `PORT=`. Each port is read
 * once and mapped once, so two ports can trade places, and a port `moves`
 * does not name — PostgreSQL's in `DATABASE_URL` — stays where it is.
 */
export function moveLocalPorts(text, moves) {
  const moved = (port) => String(moves[port] ?? port)
  return text
    .replace(/(?<=localhost:)\d+(?!\d)/g, moved)
    .replace(/^PORT=(\d+)(?=[ \t]*\r?$)/gm, (_, port) => `PORT=${moved(port)}`)
}

/**
 * The ports the web app and the API should have. A flag decides; otherwise a
 * run that just created the env files takes the first free port from each
 * file's own, and any later run keeps what is written — by then a taken port
 * is most likely this project's own dev server.
 */
export async function wantedPorts(args, current, fresh, freePort) {
  const pick = async (flag, port) =>
    flag ?? (fresh ? await freePort(port) : port)
  const wanted = {
    web: await pick(args.webPort, current.web),
    api: await pick(args.apiPort, current.api),
  }
  if (wanted.web === wanted.api)
    throw new Error(
      `the web app and the API cannot share port ${wanted.web}: pass --web-port and --api-port`
    )
  return wanted
}

// --- Running ---------------------------------------------------------------

// Corepack asks before its first download of pnpm; nothing here can answer.
const CHILD_ENV = { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: "0" }

/** Whether a command exits cleanly, quietly. */
function succeeds(command) {
  return (
    spawnSync(command, {
      cwd: ROOT,
      stdio: "ignore",
      shell: true,
      env: CHILD_ENV,
    }).status === 0
  )
}

/**
 * Runs one fixed command line through the shell — pnpm is a `.cmd` shim on
 * Windows, which only a shell starts — and stops the run when it fails.
 * Nothing a person typed is ever part of `command`.
 */
function run(command) {
  const result = spawnSync(command, {
    cwd: ROOT,
    stdio: "inherit",
    shell: true,
    env: CHILD_ENV,
  })
  if (result.status !== 0) throw new Error(`\`${command}\` failed`)
}

/** Runs one of this directory's scripts with this Node, and no shell. */
function runScript(name, args = []) {
  const result = spawnSync(
    process.execPath,
    [join(ROOT, "scripts", name), ...args],
    { cwd: ROOT, stdio: "inherit", env: CHILD_ENV }
  )
  if (result.status !== 0) throw new Error(`scripts/${name} failed`)
}

/** Everything the machine must have, checked before the first write. */
function preflight(args) {
  if (!succeeds("pnpm --version")) {
    // Corepack reads the pnpm `package.json` pins. Node 24 ships with it;
    // Node 25 and newer do not, and get the message below.
    if (!succeeds("corepack enable") || !succeeds("pnpm --version"))
      throw new Error(
        "pnpm is not on the path and Corepack could not enable it. Run `npm install -g pnpm@10`, then run this again. (Node 25 and newer ship without Corepack; on Node 24, `corepack enable` needs an administrator terminal on Windows when Node is installed for every user.)"
      )
  }
  if (args.skipDb) return
  const ownDatabase =
    "or pass --skip-db and point DATABASE_URL and DATABASE_MIGRATION_URL in apps/api/.env at a PostgreSQL 18 of your own."
  if (!succeeds("docker --version"))
    throw new Error(
      `Docker is not installed. Install Docker Desktop (or Docker Engine with the Compose plugin), start it and run this again, ${ownDatabase}`
    )
  if (!succeeds("docker info"))
    throw new Error(
      `Docker is installed but not running. Start it and run this again, ${ownDatabase}`
    )
  if (!succeeds("docker compose version"))
    throw new Error(
      `Docker has no Compose plugin (\`docker compose version\` fails). Install it and run this again, ${ownDatabase}`
    )
}

/**
 * What to say about a port this run kept although something listens on it,
 * or null. Kept, because by a second run that is most likely this project's
 * own dev server; said, because it may as well be another project's.
 */
export function busyPortNote(name, port, flag) {
  return `port ${port} is in use: if that is not this project's own ${name}, run again with ${flag} <port>`
}

async function setPorts(args, fresh, freePort, portTaken) {
  const apiEnv = readFileSync(API_ENV, "utf8")
  const webEnv = readFileSync(WEB_ENV, "utf8")
  const current = portsOf(apiEnv, webEnv)
  const wanted = await wantedPorts(args, current, fresh, freePort)
  const moves = {}
  if (wanted.web !== current.web) moves[current.web] = wanted.web
  if (wanted.api !== current.api) moves[current.api] = wanted.api
  if (Object.keys(moves).length > 0) {
    writeFileSync(API_ENV, moveLocalPorts(apiEnv, moves))
    writeFileSync(WEB_ENV, moveLocalPorts(webEnv, moves))
  }
  console.log(`web on ${wanted.web}, API on ${wanted.api}`)
  if (fresh) return
  for (const [flag, key, name] of [
    ["--web-port", "web", "web app"],
    ["--api-port", "api", "API"],
  ]) {
    const asked = args[key === "web" ? "webPort" : "apiPort"] !== undefined
    if (!asked && (await portTaken(wanted[key])))
      console.log(busyPortNote(name, wanted[key], flag))
  }
}

function summary(steps) {
  const apiEnv = readFileSync(API_ENV, "utf8")
  const { web, api } = portsOf(apiEnv, readFileSync(WEB_ENV, "utf8"))
  const db = /^DATABASE_URL=\S*@[^:/\s]+:(\d+)\//m.exec(apiEnv)?.[1]
  const lines = [
    "",
    "Ready.",
    `  Web         http://localhost:${web}`,
    `  API         http://localhost:${api}/api/v1  (Swagger: /api/docs)`,
  ]
  if (db) lines.push(`  PostgreSQL  localhost:${db}`)
  lines.push("  Start it    pnpm dev")
  if (steps.includes("db:seed"))
    lines.push(
      '  Sign in     the demo accounts in the README, "Sample workspace"'
    )
  lines.push(
    "  Mail        printed in the API's log with its link (the api pane of pnpm dev), until RESEND_API_KEY is set",
    "  Read next   docs/PROJECT.md, then AGENTS.md"
  )
  console.log(lines.join("\n"))
}

async function main() {
  const args = argsOf(process.argv.slice(2))
  if (args.help) {
    console.log(USAGE)
    return
  }
  const major = Number(process.versions.node.split(".")[0])
  if (major < NODE_MAJOR)
    throw new Error(
      `Node ${NODE_MAJOR} or newer is needed, and this is ${process.versions.node}: see .nvmrc.`
    )
  // Loaded only now: it imports TypeScript sources through Node's type
  // stripping, which an older Node fails on before it could say why.
  const { freePort, portTaken, PENDING, PLACEHOLDER } =
    await import("./init-project.mjs")

  const state = {
    placeholder: readFileSync(APP_CONSTANTS, "utf8").includes(
      `APP_NAME = "${PLACEHOLDER.name}"`
    ),
    unfinished: existsSync(PENDING),
    tty: Boolean(process.stdin.isTTY),
    modules: moduleNames(),
  }
  const problem = problemOf(args, state)
  if (problem) throw new Error(problem)
  const steps = stepsFor(args, state)

  if (args.dryRun) {
    console.log("Would run, in order:")
    for (const step of steps) {
      const detail = step === "modules" ? `: ${args.modules.join(", ")}` : ""
      console.log(`  ${STEPS[step]}${detail}`)
    }
    return
  }
  if (
    !state.placeholder &&
    (args.name || args.slug || args.brand || args.dbPort)
  )
    console.log(
      "Already initialised: keeping the project's name, brand and PostgreSQL port."
    )

  preflight(args)
  // Asked before any step can create them: only a run that makes the env
  // files chooses their ports — or one that finishes a first setup which
  // stopped after writing them and before it reached the ports.
  const fresh =
    (!existsSync(API_ENV) && !existsSync(WEB_ENV)) || state.unfinished
  const runners = {
    rename: () => runScript("init-project.mjs", renameArgs(args, state)),
    env: () => runScript("init-env.mjs"),
    install: () => run("pnpm install"),
    format: () => {
      run("pnpm exec prettier --write . --log-level warn")
      rmSync(PENDING, { force: true })
    },
    // One at a time: each registers in files the next one edits too.
    modules: () => {
      for (const name of args.modules) runScript("add-module.mjs", [name])
    },
    ports: () => setPorts(args, fresh, freePort, portTaken),
    "db:up": () => run("pnpm db:up"),
    "db:migrate": () => run("pnpm db:migrate"),
    "db:runtime": () => run("pnpm db:runtime"),
    "db:seed": () => run("pnpm db:seed"),
  }
  for (const [index, step] of steps.entries()) {
    console.log(`\n[${index + 1}/${steps.length}] ${STEPS[step]}`)
    try {
      await runners[step]()
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error(
        `${reason}\nStopped at step ${index + 1} of ${steps.length}. Fix it and run the same command again: the steps already done are safe to repeat.`,
        { cause: error }
      )
    }
  }
  summary(steps)
}

if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
