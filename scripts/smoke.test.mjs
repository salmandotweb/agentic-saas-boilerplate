/**
 * `pnpm test:smoke`'s pure parts (`smoke.mjs`), and what keeps the smoke
 * workspace out of everyone else's way (architecture 08 § Smoke): the
 * services run on the script's environment alone, the run's database is
 * named after the configured one, the spec finds its own mail in the
 * worker's log, and `apps/smoke` neither joins `pnpm test` or `pnpm build`
 * nor puts Playwright in an image.
 *
 * Run with `node --test scripts/smoke.test.mjs` (`pnpm guards` runs it).
 */
import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

import { mailLink } from "../apps/smoke/src/mail-log.ts"

import {
  appEnvNames,
  buildEnv,
  onDatabase,
  originsOf,
  PORT_BASES,
  serviceEnv,
  smokeNames,
  withoutAppEnv,
} from "./smoke.mjs"

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)))
const json = (path) => JSON.parse(readFileSync(join(ROOT, path), "utf8"))

const names = appEnvNames(json("turbo.json"))
const origins = originsOf(PORT_BASES)

test("a service gets none of the shell's app variables", () => {
  const shell = {
    PATH: "/usr/bin",
    CI: "true",
    NODE_ENV: "test",
    DATABASE_URL: "postgresql://someone:else@db.example/app",
    RESEND_API_KEY: "re_live",
    API_INTERNAL_URL: "http://api.internal:4000",
  }
  const base = withoutAppEnv(shell, names)
  assert.deepEqual(base, { PATH: "/usr/bin", CI: "true" })
  // The shell's own is left as it was.
  assert.equal(shell.RESEND_API_KEY, "re_live")

  const env = serviceEnv(base, {
    origins,
    ports: PORT_BASES,
    databaseUrl: "postgresql://run:secret@localhost:5436/acme_smoke",
  })
  for (const service of [env.api, env.worker]) {
    // No key, so the worker logs a mail instead of sending it; development,
    // so that line carries the link the spec follows.
    assert.equal(service.RESEND_API_KEY, undefined)
    assert.equal(service.NODE_ENV, "development")
    assert.equal(
      service.DATABASE_URL,
      "postgresql://run:secret@localhost:5436/acme_smoke"
    )
    // The origin the browser is on is the one the API trusts and links to.
    assert.equal(service.CORS_ORIGIN, origins.web)
    assert.equal(service.APP_URL, origins.web)
    assert.equal(service.API_URL, origins.api)
  }
  assert.equal(env.api.PORT, String(PORT_BASES.api))
  assert.equal(env.worker.PORT, String(PORT_BASES.worker))
})

test("the web app runs on the origins it was built for", () => {
  const base = { PATH: "/usr/bin" }
  const built = buildEnv(base, origins)
  const { web } = serviceEnv(base, {
    origins,
    ports: PORT_BASES,
    databaseUrl: "postgresql://run:secret@localhost:5436/acme_smoke",
  })
  for (const name of ["NEXT_PUBLIC_API_URL", "NEXT_PUBLIC_SITE_URL"]) {
    assert.equal(web[name], built[name])
  }
  assert.equal(built.NEXT_PUBLIC_API_URL, origins.api)
  assert.equal(built.NEXT_PUBLIC_SITE_URL, origins.web)
  // Blank, not absent: an env file cannot turn the same-origin proxy on.
  assert.equal(built.API_INTERNAL_URL, "")
  assert.equal(web.NODE_ENV, "production")
  assert.equal(web.PORT, String(PORT_BASES.web))
  assert.equal(web.HOSTNAME, "localhost")
  assert.equal(web.DATABASE_URL, undefined)
})

test("the run's database and login are named after the configured one", () => {
  const owner = new URL("postgresql://acme:owner-pw@localhost:5436/acme")
  assert.deepEqual(smokeNames(owner), {
    database: "acme_smoke",
    login: "acme_smoke_runtime",
  })
  assert.equal(
    onDatabase(owner, "acme_smoke"),
    "postgresql://acme:owner-pw@localhost:5436/acme_smoke"
  )
  // Made up for each run, as the script makes the real one up: nothing here
  // is a credential, and a literal would read as one.
  const made = randomBytes(6).toString("hex")
  assert.equal(
    onDatabase(owner, "acme_smoke", {
      user: "acme_smoke_runtime",
      password: made,
    }),
    `postgresql://acme_smoke_runtime:${made}@localhost:5436/acme_smoke`
  )
  // The name goes into SQL as an identifier, so it is checked first.
  assert.throws(
    () => smokeNames(new URL('postgresql://a:b@localhost/app"; drop')),
    /lowercase letters, digits and underscores/
  )
})

test("the spec finds its own mail's link in the worker's log", () => {
  const mine = { template: "verify-email", domain: "smoke-1a2b3c4d.test" }
  const link = "http://localhost:3100/verify?token=abc_DEF-123"
  // pino-pretty's line in development, colours included, and the JSON line
  // of any other logger: the link is read from either.
  const fields = `"queue":"mail","job":"send-mail","job_id":"verify-email/01a2c6a4-0efa-77c0-9602-9181afefed40","context":"LogTransport","template":"verify-email","to":["n•••@smoke-1a2b3c4d.test"],"link":"${link}"`
  const pretty = `[16:02:11.482] \u001b[32mINFO\u001b[39m: \u001b[36mmail logged, not sent\u001b[39m \u001b[90m{${fields}}\u001b[39m`
  const plain = `{"level":"info",${fields},"msg":"mail logged, not sent"}`
  for (const line of [pretty, plain]) {
    assert.equal(mailLink(`booting\n${line}\nlistening\n`, mine), link)
  }

  // Another run's mail, another template and a line without a link are not it.
  const others = [
    pretty.replaceAll("smoke-1a2b3c4d.test", "smoke-99999999.test"),
    // The welcome mail's line names the first one in its job id only.
    pretty.replace('"template":"verify-email"', '"template":"welcome"'),
    pretty.replace(`,"link":"${link}"`, ""),
    `request completed {"path":"/verify","link":"${link}"}`,
  ]
  assert.equal(mailLink(others.join("\n"), mine), undefined)
})

test("apps/smoke stays out of pnpm test, pnpm build and both images", () => {
  const manifest = json("apps/smoke/package.json")
  // `turbo test` and `turbo build` run every workspace's script of that
  // name: with neither, CI's `ci` job never starts a browser.
  for (const script of ["test", "test:e2e", "build", "dev", "start"]) {
    assert.equal(manifest.scripts[script], undefined, script)
  }
  // `playwright` carries the test runner. `@playwright/test` is Next's
  // optional peer: with it in the workspace, pnpm resolves it for `next` and
  // writes Playwright into the lockfile entries both images install from.
  const dependencies = {
    ...manifest.dependencies,
    ...manifest.devDependencies,
  }
  assert.ok(dependencies.playwright, "apps/smoke depends on playwright")
  assert.equal(dependencies["@playwright/test"], undefined)
  for (const workspace of [
    "apps/api",
    "apps/web",
    "packages/ui",
    "packages/shared",
    "packages/email",
  ]) {
    const other = json(`${workspace}/package.json`)
    const theirs = { ...other.dependencies, ...other.devDependencies }
    assert.equal(theirs.smoke, undefined, `${workspace} depends on smoke`)
    assert.equal(theirs.playwright, undefined, `${workspace} has Playwright`)
  }
})
