/**
 * `bootstrap.mjs`'s decisions, without running a step: the command line it
 * accepts and refuses, the steps a template, a named project and each flag
 * get, the modules `--with` adds and where in the run, and the ports — read from, and moved in, the real `.env.example`
 * files, so a change to how they spell a local origin fails here instead of
 * on someone's first run. `web-dev.mjs` reads the web's port the same way,
 * and is held to the same files.
 *
 * Run with `node --test scripts/bootstrap.test.mjs` (`pnpm guards`).
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

import { moduleNames } from "./add-module.mjs"
import {
  argsOf,
  DEFAULT_API_PORT,
  moveLocalPorts,
  portsOf,
  busyPortNote,
  problemOf,
  renameArgs,
  STEPS,
  stepsFor,
  wantedPorts,
} from "./bootstrap.mjs"
import { DEFAULT_WEB_PORT, sitePort } from "./web-dev.mjs"

const API_EXAMPLE = readFileSync(
  new URL("../apps/api/.env.example", import.meta.url),
  "utf8"
)

const WEB_EXAMPLE = readFileSync(
  new URL("../apps/web/.env.example", import.meta.url),
  "utf8"
)

const TEMPLATE = { placeholder: true, tty: false }
const NAMED = { placeholder: false, tty: false }

/** A machine where every port in `taken` is in use. */
const freePortBeside =
  (...taken) =>
  async (from) => {
    let port = from
    while (taken.includes(port)) port += 1
    return port
  }

test("reads values, switches and ports from the command line", () => {
  assert.deepEqual(
    argsOf([
      "--name",
      "Ship Guild",
      "--brand",
      "#e11d48",
      "--web-port",
      "3100",
      "-y",
      "--no-seed",
    ]),
    {
      name: "Ship Guild",
      brand: "#e11d48",
      webPort: 3100,
      keepName: false,
      yes: true,
      skipDb: false,
      noSeed: true,
      dryRun: false,
      help: false,
    }
  )
})

test("refuses a command line it cannot mean", () => {
  assert.throws(() => argsOf(["--nmae", "X"]), /unknown option --nmae/)
  assert.throws(() => argsOf(["--name"]), /--name needs a value/)
  assert.throws(() => argsOf(["--name", "--yes"]), /--name needs a value/)
  for (const port of ["80", "70000", "3000.5", "web"]) {
    assert.throws(() => argsOf(["--api-port", port]), /bad port/, port)
  }
  assert.throws(
    () => argsOf(["--keep-name", "--name", "Ship Guild"]),
    /--keep-name leaves the template's name/
  )
})

test("reads the modules to add as one list, each once, in the order asked", () => {
  assert.deepEqual(argsOf(["--with", "uploads"]).modules, ["uploads"])
  assert.deepEqual(argsOf(["--with", "uploads, search,uploads"]).modules, [
    "uploads",
    "search",
  ])
  // Not given, not there: a run without it plans no module step.
  assert.equal(Object.hasOwn(argsOf(["--yes"]), "modules"), false)
  assert.equal(Object.hasOwn(argsOf(["--with", "uploads"]), "with"), false)
  // It goes with any other flag, the template's own name included.
  assert.deepEqual(argsOf(["--keep-name", "--with", "uploads"]).modules, [
    "uploads",
  ])
})

test("refuses a --with it cannot mean", () => {
  assert.throws(() => argsOf(["--with"]), /--with needs a value/)
  assert.throws(() => argsOf(["--with", "--yes"]), /--with needs a value/)
  assert.throws(() => argsOf(["--with", " , "]), /--with needs the modules/)
  // A module's name is a directory's: nothing that walks out of the folder,
  // nothing a shell would read.
  for (const name of ["../uploads", "Uploads", "uploads;ls", "up loads"]) {
    assert.throws(
      () => argsOf(["--with", name]),
      /is not a module's name/,
      name
    )
  }
})

test("refuses a module that does not exist before any step runs", () => {
  const state = { ...TEMPLATE, modules: ["uploads"] }
  const args = (list) => argsOf(["--name", "Ship Guild", "--with", list])
  assert.equal(problemOf(args("uploads"), state), null)
  assert.match(
    problemOf(args("uploads,search"), state),
    /--with: there is no module "search"\. Available: uploads\./
  )
  assert.match(
    problemOf(args("uploads"), { ...TEMPLATE, modules: [] }),
    /Available: none yet\./
  )
  // The name comes first: without one there is nothing to add a module to.
  assert.match(problemOf(argsOf(["--with", "uploads"]), state), /Pass --name/)
  // Every module the repository ships can be asked for.
  const shipped = moduleNames()
  assert.ok(shipped.includes("uploads"))
  assert.equal(
    problemOf(args(shipped.join(",")), { ...TEMPLATE, modules: shipped }),
    null
  )
})

test("adds modules after the project has its name, and before the migrations run", () => {
  const rest = ["ports", "db:up", "db:migrate", "db:runtime", "db:seed"]
  assert.deepEqual(
    stepsFor(argsOf(["--name", "Ship Guild", "--with", "uploads"]), TEMPLATE),
    ["rename", "modules", ...rest]
  )
  // The same command again: the installer leaves a module that is there alone.
  assert.deepEqual(
    stepsFor(argsOf(["--name", "Ship Guild", "--with", "uploads"]), NAMED),
    ["env", "install", "modules", ...rest]
  )
  // Its files and its migration are written with no database at all.
  assert.deepEqual(
    stepsFor(argsOf(["--with", "uploads", "--skip-db"]), NAMED),
    ["env", "install", "modules", "ports"]
  )
  assert.equal(stepsFor(argsOf([]), NAMED).includes("modules"), false)
})

test("asks for a name only where nobody can be asked", () => {
  assert.match(problemOf(argsOf([]), TEMPLATE), /Pass --name/)
  assert.equal(problemOf(argsOf([]), { ...TEMPLATE, tty: true }), null)
  assert.equal(problemOf(argsOf(["--name", "Ship Guild"]), TEMPLATE), null)
  assert.equal(problemOf(argsOf(["--yes"]), TEMPLATE), null)
  assert.equal(problemOf(argsOf(["--keep-name"]), TEMPLATE), null)
  assert.equal(problemOf(argsOf([]), NAMED), null)
})

test("renames a template once, and never a project that has its name", () => {
  const all = ["ports", "db:up", "db:migrate", "db:runtime", "db:seed"]
  assert.deepEqual(stepsFor(argsOf(["--name", "Ship Guild"]), TEMPLATE), [
    "rename",
    ...all,
  ])
  // The same command again, after the rename: nothing is renamed twice.
  assert.deepEqual(stepsFor(argsOf(["--name", "Ship Guild"]), NAMED), [
    "env",
    "install",
    ...all,
  ])
  assert.deepEqual(stepsFor(argsOf(["--keep-name"]), TEMPLATE), [
    "env",
    "install",
    ...all,
  ])
})

test("formats a project whose first setup stopped after the rename", () => {
  // The rename's own install failed: the files are renamed and unformatted,
  // and the same command again must leave them ready to commit.
  const steps = stepsFor(argsOf(["--name", "Ship Guild"]), {
    ...NAMED,
    unfinished: true,
  })
  assert.deepEqual(steps.slice(0, 3), ["env", "install", "format"])
  // A template is never formatted ahead of its rename, which formats.
  assert.equal(
    stepsFor(argsOf(["--name", "Ship Guild"]), {
      ...TEMPLATE,
      unfinished: true,
    }).includes("format"),
    false
  )
  assert.equal(stepsFor(argsOf([]), NAMED).includes("format"), false)
})

test("says which flag moves a port it kept although something listens there", () => {
  const note = busyPortNote("web app", 3000, "--web-port")
  assert.match(note, /port 3000 is in use/)
  assert.match(note, /--web-port <port>/)
})

test("leaves the database, or only its sample rows, alone when told to", () => {
  assert.deepEqual(stepsFor(argsOf(["--skip-db"]), NAMED), [
    "env",
    "install",
    "ports",
  ])
  assert.deepEqual(stepsFor(argsOf(["--no-seed"]), NAMED), [
    "env",
    "install",
    "ports",
    "db:up",
    "db:migrate",
    "db:runtime",
  ])
})

test("names every step it can plan", () => {
  const planned = new Set(
    [
      [],
      ["--skip-db"],
      ["--no-seed"],
      ["--keep-name"],
      ["--with", "uploads"],
    ].flatMap((argv) => [
      ...stepsFor(argsOf(argv), TEMPLATE),
      ...stepsFor(argsOf(argv), NAMED),
      ...stepsFor(argsOf(argv), { ...NAMED, unfinished: true }),
    ])
  )
  assert.deepEqual([...planned].sort(), Object.keys(STEPS).sort())
})

test("hands the rename its values, and the defaults where nobody can answer", () => {
  const args = argsOf(["--name", "Ship Guild", "--db-port", "5440"])
  assert.deepEqual(renameArgs(args, TEMPLATE), [
    "--name",
    "Ship Guild",
    "--port",
    "5440",
    "--yes",
  ])
  assert.deepEqual(renameArgs(args, { ...TEMPLATE, tty: true }), [
    "--name",
    "Ship Guild",
    "--port",
    "5440",
  ])
})

test("reads both local ports from the env templates", () => {
  assert.deepEqual(portsOf(API_EXAMPLE, WEB_EXAMPLE), {
    api: DEFAULT_API_PORT,
    web: DEFAULT_WEB_PORT,
  })
  assert.deepEqual(portsOf("", ""), {
    api: DEFAULT_API_PORT,
    web: DEFAULT_WEB_PORT,
  })
})

test("moves the web and API ports in every origin, and nothing else", () => {
  const moves = { [DEFAULT_WEB_PORT]: 3007, [DEFAULT_API_PORT]: 4002 }
  const api = moveLocalPorts(API_EXAMPLE, moves)
  const web = moveLocalPorts(WEB_EXAMPLE, moves)

  assert.deepEqual(portsOf(api, web), { api: 4002, web: 3007 })
  assert.match(api, /^PORT=4002$/m)
  assert.match(api, /^CORS_ORIGIN=http:\/\/localhost:3007$/m)
  assert.match(api, /^APP_URL=http:\/\/localhost:3007$/m)
  assert.match(api, /^API_URL=http:\/\/localhost:4002$/m)
  assert.match(web, /^NEXT_PUBLIC_API_URL=http:\/\/localhost:4002$/m)
  assert.match(web, /^NEXT_PUBLIC_SITE_URL=http:\/\/localhost:3007$/m)
  assert.doesNotMatch(api + web, /localhost:(3000|4000)(?!\d)/)

  // PostgreSQL's port and the deployment's private origin are not local
  // dev-server ports: both stay as the templates wrote them.
  const database = /^DATABASE_URL=.*$/m
  assert.equal(database.exec(api)[0], database.exec(API_EXAMPLE)[0])
  assert.match(web, /api\.internal:4000/)
})

test("lets two ports trade places", () => {
  const swapped = moveLocalPorts(
    "PORT=4000\nAPP_URL=http://localhost:3000\nAPI_URL=http://localhost:4000\n",
    { 3000: 4000, 4000: 3000 }
  )
  assert.equal(
    swapped,
    "PORT=3000\nAPP_URL=http://localhost:4000\nAPI_URL=http://localhost:3000\n"
  )
})

test("picks free ports once, when it creates the env files", async () => {
  const current = { web: 3000, api: 4000 }
  const busy = freePortBeside(3000, 3001, 4000)

  assert.deepEqual(await wantedPorts(argsOf([]), current, true, busy), {
    web: 3002,
    api: 4001,
  })
  // A later run keeps what is written: a taken port is its own dev server.
  assert.deepEqual(await wantedPorts(argsOf([]), current, false, busy), current)
  // A flag decides on any run.
  assert.deepEqual(
    await wantedPorts(argsOf(["--web-port", "3100"]), current, false, busy),
    { web: 3100, api: 4000 }
  )
  await assert.rejects(
    wantedPorts(argsOf(["--web-port", "4000"]), current, false, busy),
    /cannot share port 4000/
  )
})

test("starts the dev server on the port the web's origin names", () => {
  assert.equal(sitePort("NEXT_PUBLIC_SITE_URL=http://localhost:3007\n"), 3007)
  assert.equal(
    sitePort('NEXT_PUBLIC_SITE_URL="http://127.0.0.1:3010"\r\n'),
    3010
  )
  for (const text of [
    "",
    "# NEXT_PUBLIC_SITE_URL=http://localhost:3007",
    "NEXT_PUBLIC_SITE_URL=http://localhost",
    "NEXT_PUBLIC_SITE_URL=https://app.example.com:8443",
    "NEXT_PUBLIC_SITE_URL=not a url",
  ]) {
    assert.equal(sitePort(text), DEFAULT_WEB_PORT, text)
  }
})
