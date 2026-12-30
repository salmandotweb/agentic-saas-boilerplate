// `.railway/railway.ts` declares the Railway project: the database, the three
// services and the variables that wire them (deploy/railway/README.md).
// Railway reads it only when someone runs `railway config plan`, so nothing a
// push runs would notice it rot. This holds it to what can be checked without
// a live project: the SDK's own types, and what the file says against the
// Dockerfiles, the env schemas and the workspaces it names.
//
// Run by `pnpm guards` (node --test scripts/*.test.mjs).

import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { after, test } from "node:test"
import { fileURLToPath, pathToFileURL } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const FILE = ".railway/railway.ts"
const read = (path) => readFileSync(join(ROOT, path), "utf8")
const SOURCE = read(FILE)

/** The SDK's entry point for `import`, as a URL a copy elsewhere can load. */
const SDK = import.meta.resolve("railway/iac")

const REPOSITORY = "example/product"

/**
 * The strictness the file is held to. No tsconfig: the file stands alone, and
 * the CLI runs it with Node's type stripping, which `erasableSyntaxOnly`
 * keeps it inside of.
 */
const TSC_FLAGS = [
  "--noEmit",
  "--ignoreConfig",
  "--strict",
  "--target",
  "es2022",
  "--lib",
  "es2022,dom",
  "--module",
  "esnext",
  "--moduleResolution",
  "bundler",
  "--verbatimModuleSyntax",
  "--erasableSyntaxOnly",
  "--noUncheckedIndexedAccess",
  "--skipLibCheck",
]

const scratch = mkdtempSync(join(tmpdir(), "railway-config-"))
after(() => rmSync(scratch, { recursive: true, force: true }))
let copies = 0

/** `source` with the one-line declaration of `name` set to `value`. */
function withConstant(source, name, value) {
  const declaration = new RegExp(`^const ${name}: string = "[^"\\n]*"$`, "m")
  assert.match(
    source,
    declaration,
    `${FILE} no longer declares ${name} as \`const ${name}: string = "..."\` on one line, which is how this guard sets it`
  )
  return source.replace(
    declaration,
    `const ${name}: string = ${JSON.stringify(value)}`
  )
}

/**
 * What the file declares for a repository and an origin: the project as the
 * CLI receives it, as plain data. The file is evaluated from a copy, so the
 * guard holds whatever a builder has set the two constants to.
 */
async function declared({ repository = REPOSITORY, origin = "" } = {}) {
  let source = SOURCE.replace('from "railway/iac"', `from "${SDK}"`)
  assert.notEqual(source, SOURCE, `${FILE} no longer imports from railway/iac`)
  source = withConstant(source, "REPOSITORY", repository)
  source = withConstant(source, "ORIGIN", origin)
  const copy = join(scratch, `railway-${copies++}.ts`)
  writeFileSync(copy, source)
  const { default: program } = await import(pathToFileURL(copy).href)
  const { createRailwayContext, project } = await import(SDK)
  const definition = await program(
    createRailwayContext({ environment: "production" }),
    project
  )
  return JSON.parse(JSON.stringify(definition))
}

/** The database's name, as references spell it. */
const named = (address) => address.replace(/^[a-z]+\./, "")

/** A variable as Railway stores it: a value, a `${{reference}}` or a generator. */
function valueOf(variable) {
  if (variable.type === "literal") return variable.value
  if (variable.type === "reference") {
    return `\${{${named(variable.resource)}.${variable.output}}}`
  }
  return variable.value.generator
}

/** A service's variables, each as Railway stores it. */
const variablesOf = (service) =>
  Object.fromEntries(
    Object.entries(service.variables).map(([key, variable]) => [
      key,
      valueOf(variable),
    ])
  )

const serviceOf = (definition, name) =>
  definition.resources.find(
    (resource) => resource.type === "service" && resource.name === name
  )

/** The keys an example env file lists, set or commented out. */
const exampleKeys = (path) =>
  [...read(path).matchAll(/^(?:# ?)?([A-Z][A-Z0-9_]*)=/gm)].map(
    ([, key]) => key
  )

/** Whether one of the file's `ignore` patterns covers `key` on `service`. */
function ignored(patterns, service, key) {
  return patterns.some((pattern) => {
    const [scope, name] = pattern.includes("/")
      ? pattern.split("/")
      : [undefined, pattern]
    if (scope !== undefined && scope !== service) return false
    const shape = name
      .split("*")
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*")
    return new RegExp(`^${shape}$`).test(key)
  })
}

/** What a Dockerfile's last stage runs, exposes and asks for its health. */
function imageOf(path) {
  const text = read(path)
  const command = /^CMD (\[.*\])$/m.exec(text)
  const port = /^EXPOSE (\d+)$/m.exec(text)
  const health = /^\s+CMD wget [^\n]*\$\{PORT\}(\/[^"\s]*)"/m.exec(text)
  assert.ok(command && port && health, `${path} is not laid out as expected`)
  return {
    start: JSON.parse(command[1]).join(" "),
    port: port[1],
    health: health[1],
  }
}

/** Every workspace `dir` depends on, itself included, as directories. */
function workspacesOf(dir) {
  const manifests = ["apps", "packages"].flatMap((group) =>
    readdirSync(join(ROOT, group), { withFileTypes: true })
      .filter((entry) =>
        existsSync(join(ROOT, group, entry.name, "package.json"))
      )
      .map((entry) => `${group}/${entry.name}`)
  )
  const byName = new Map(
    manifests.map((path) => [
      JSON.parse(read(`${path}/package.json`)).name,
      path,
    ])
  )
  const seen = new Set()
  const visit = (path) => {
    if (seen.has(path)) return
    seen.add(path)
    const manifest = JSON.parse(read(`${path}/package.json`))
    const needs = { ...manifest.dependencies, ...manifest.devDependencies }
    for (const [name, range] of Object.entries(needs)) {
      if (String(range).startsWith("workspace:")) visit(byName.get(name))
    }
  }
  visit(dir)
  return [...seen].sort()
}

const project = await declared()
const api = serviceOf(project, "api")
const worker = serviceOf(project, "worker")
const web = serviceOf(project, "web")
const database = project.resources.find(({ type }) => type === "database")

test("typechecks against the SDK's declarations", () => {
  const require = createRequire(import.meta.url)
  const tsc = require.resolve("typescript/bin/tsc")
  const run = spawnSync(process.execPath, [tsc, ...TSC_FLAGS, FILE], {
    cwd: ROOT,
    encoding: "utf8",
  })
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`)
})

test("declares nothing until the repository is named", async () => {
  for (const repository of ["", "product", "https://github.com/a/b"]) {
    await assert.rejects(
      declared({ repository }),
      /Set REPOSITORY at the top of \.railway\/railway\.ts/,
      repository
    )
  }
})

test("declares the database and the three services, built from the repository", () => {
  assert.deepEqual(
    project.resources.map(({ type, name }) => `${type} ${name}`),
    [
      `database ${database.name}`,
      "service api",
      "service worker",
      "service web",
    ]
  )
  assert.equal(database.engine, "postgres")
  for (const service of [api, worker, web]) {
    assert.deepEqual(
      service.source,
      // `checkSuites` is Wait for CI: nothing deploys from a red commit.
      { type: "github", repo: REPOSITORY, branch: "main", checkSuites: true },
      service.name
    )
  }
})

test("builds each service from its Dockerfile and starts what the image holds", () => {
  const images = {
    api: "apps/api/Dockerfile",
    worker: "apps/api/Dockerfile",
    web: "apps/web/Dockerfile",
  }
  for (const service of [api, worker, web]) {
    assert.equal(service.build.builder, "DOCKERFILE", service.name)
    assert.equal(service.build.dockerfilePath, images[service.name])
    assert.ok(existsSync(join(ROOT, service.build.dockerfilePath)))
  }
  assert.equal(api.deploy.startCommand, imageOf(images.api).start)
  assert.equal(web.deploy.startCommand, imageOf(images.web).start)
  // The worker is the API's image on its other entrypoint.
  assert.equal(worker.deploy.startCommand, "node dist/worker.js")
  for (const service of [api, worker]) {
    const [command] = service.deploy.preDeployCommand
    assert.equal(service.deploy.preDeployCommand.length, 1, service.name)
    assert.equal(command, "node dist/database/predeploy.js", service.name)
  }
  assert.equal(web.deploy.preDeployCommand, undefined)
  // Each `dist/` entrypoint is compiled from a source of the same name.
  for (const entry of ["main", "worker", "database/predeploy"]) {
    assert.ok(existsSync(join(ROOT, `apps/api/src/${entry}.ts`)), entry)
  }
})

test("rebuilds a service when anything its image is built from changes", () => {
  const apps = { api: "apps/api", worker: "apps/api", web: "apps/web" }
  for (const service of [api, worker, web]) {
    const patterns = service.build.watchPatterns
    for (const pattern of patterns) {
      assert.match(pattern, /^\//, `${service.name}: ${pattern}`)
      const path = pattern.slice(1).replace(/\/\*\*$/, "")
      assert.ok(
        existsSync(join(ROOT, path)),
        `${service.name} watches ${pattern}, which is not in the repository`
      )
    }
    for (const workspace of workspacesOf(apps[service.name])) {
      assert.ok(
        patterns.includes(`/${workspace}/**`),
        `${service.name} is built from ${workspace} and does not watch it`
      )
    }
    for (const file of ["package.json", "pnpm-lock.yaml", ".dockerignore"]) {
      assert.ok(patterns.includes(`/${file}`), `${service.name}: ${file}`)
    }
  }
  // The web image renders the API reference from the committed document.
  assert.ok(web.build.watchPatterns.includes("/apps/api/openapi.json"))
})

test("restarts a crashed service and lets a replaced one finish its work", () => {
  for (const service of [api, worker, web]) {
    assert.equal(service.deploy.restartPolicyType, "ON_FAILURE", service.name)
    assert.equal(service.deploy.restartPolicyMaxRetries, 10, service.name)
  }
  assert.equal(api.deploy.drainingSeconds, 30)
  assert.equal(web.deploy.drainingSeconds, 30)
  assert.equal(worker.deploy.drainingSeconds, 150)
  // A model call in flight ends by itself only if the worker outlives the
  // longest a provider may stay silent.
  const silence = /AI_PROVIDER_TIMEOUT_MS: z[^,]*\.default\((\d+)\)/.exec(
    read("apps/api/src/config/env.ts")
  )
  assert.ok(silence, "AI_PROVIDER_TIMEOUT_MS has no default to compare with")
  assert.ok(worker.deploy.drainingSeconds * 1000 > Number(silence[1]))
})

test("checks each service's health where its image answers, on the port it listens on", () => {
  const apiImage = imageOf("apps/api/Dockerfile")
  const webImage = imageOf("apps/web/Dockerfile")
  for (const service of [api, worker]) {
    assert.equal(service.deploy.healthcheckPath, apiImage.health, service.name)
    assert.equal(variablesOf(service).PORT, apiImage.port, service.name)
  }
  assert.equal(web.deploy.healthcheckPath, webImage.health)
  assert.equal(variablesOf(web).PORT, webImage.port)
  for (const service of [api, worker, web]) {
    assert.ok(service.deploy.healthcheckTimeout >= 60, service.name)
  }
  assert.equal(
    variablesOf(web).API_INTERNAL_URL,
    `http://\${{api.RAILWAY_PRIVATE_DOMAIN}}:${apiImage.port}`
  )
})

test("queries as the runtime role and migrates as the owner", () => {
  const role = /runtimeRole: "([a-z_]+)"/.exec(
    read("apps/api/src/database/database.config.ts")
  )
  assert.ok(role, "database.config.ts no longer names the runtime role")
  const db = database.name
  const owner = `\${{${db}.DATABASE_URL}}`
  assert.equal(
    variablesOf(api).DATABASE_URL,
    `postgresql://${role[1]}:\${{RUNTIME_DB_PASSWORD}}@\${{${db}.PGHOST}}:\${{${db}.PGPORT}}/\${{${db}.PGDATABASE}}`
  )
  // One value, so the two services can never log in differently.
  assert.equal(variablesOf(worker).DATABASE_URL, "${{api.DATABASE_URL}}")
  for (const service of [api, worker]) {
    assert.equal(variablesOf(service).DATABASE_MIGRATION_URL, owner)
    assert.notEqual(variablesOf(service).DATABASE_URL, owner, service.name)
  }
  for (const key of Object.keys(web.variables)) {
    assert.doesNotMatch(key, /DATABASE/, "the web app holds no database URL")
  }
})

test("generates the two secrets in a form the code accepts", () => {
  // Hex: the password sits inside a URL, where other characters mean things.
  assert.equal(
    variablesOf(api).RUNTIME_DB_PASSWORD,
    '${{secret(64, "abcdef0123456789")}}'
  )
  const key =
    /^([a-z][a-z0-9]{0,7}):\$\{\{secret\((\d+), "([^"]+)"\)\}\}(=*)$/.exec(
      variablesOf(api).APP_ENCRYPTION_KEY
    )
  assert.ok(key, variablesOf(api).APP_ENCRYPTION_KEY)
  const [, , length, alphabet, padding] = key
  assert.match(alphabet, /^[A-Za-z0-9+/]{64}$/)
  assert.equal(new Set(alphabet).size, 64)
  // Whatever Railway draws from that alphabet decodes to 32 bytes, which is
  // what `APP_ENCRYPTION_KEY` has to hold (`apps/api/src/config/env.ts`).
  for (const char of ["A", "/", "z"]) {
    const material = `${char.repeat(Number(length))}${padding}`
    assert.equal(Buffer.from(material, "base64").length, 32, material)
  }
  assert.equal(
    variablesOf(worker).APP_ENCRYPTION_KEY,
    "${{api.APP_ENCRYPTION_KEY}}"
  )
  // Sealed, neither could be read back: rotating the key prepends an entry to
  // the current value, and the worker reads both through a reference.
  for (const name of ["RUNTIME_DB_PASSWORD", "APP_ENCRYPTION_KEY"]) {
    assert.equal(api.variables[name].value.isSealed, undefined, name)
  }
})

test("serves one origin: Railway's domain for the web app until the product has its own", async () => {
  const generated = "https://${{web.RAILWAY_PUBLIC_DOMAIN}}"
  for (const service of [api, worker]) {
    const variables = variablesOf(service)
    for (const key of ["APP_URL", "API_URL", "CORS_ORIGIN"]) {
      assert.equal(variables[key], generated, `${service.name} ${key}`)
    }
  }
  // The web app reads its own domain from itself.
  for (const key of ["NEXT_PUBLIC_SITE_URL", "NEXT_PUBLIC_API_URL"]) {
    assert.equal(variablesOf(web)[key], "https://${{RAILWAY_PUBLIC_DOMAIN}}")
  }
  assert.equal(web.networking, undefined)

  const origin = "https://app.example.com"
  const own = await declared({ origin })
  for (const name of ["api", "worker"]) {
    const variables = variablesOf(serviceOf(own, name))
    for (const key of ["APP_URL", "API_URL", "CORS_ORIGIN"]) {
      assert.equal(variables[key], origin, `${name} ${key}`)
    }
  }
  const ownWeb = serviceOf(own, "web")
  assert.equal(variablesOf(ownWeb).NEXT_PUBLIC_SITE_URL, origin)
  assert.equal(variablesOf(ownWeb).NEXT_PUBLIC_API_URL, origin)
  // On the port the web image listens on, not the SDK's default.
  assert.deepEqual(ownWeb.networking, {
    customDomains: {
      "app.example.com": { port: Number(variablesOf(ownWeb).PORT) },
    },
  })
  for (const name of ["api", "worker"]) {
    assert.equal(serviceOf(own, name).networking, undefined, name)
  }
})

test("takes a loopback stand-in without attaching it, and refuses a malformed origin", async () => {
  const standIn = "http://localhost:3000"
  const rehearsal = await declared({ origin: standIn })
  assert.equal(variablesOf(serviceOf(rehearsal, "api")).APP_URL, standIn)
  assert.equal(
    variablesOf(serviceOf(rehearsal, "web")).NEXT_PUBLIC_SITE_URL,
    standIn
  )
  assert.equal(serviceOf(rehearsal, "web").networking, undefined)
  for (const origin of [
    "app.example.com",
    "https://app.example.com/",
    "https://app.example.com/app",
  ]) {
    await assert.rejects(declared({ origin }), /ORIGIN/, origin)
  }
  // Railway's own domain is not one to attach as the product's.
  await assert.rejects(
    declared({ origin: "https://web-production-1a2b.up.railway.app" }),
    /Leave ORIGIN empty/
  )
})

test("sets only variables the services read, the same ones on the API and the worker", () => {
  const schema = read("apps/api/src/config/env.ts")
  // Not read by the code: `DATABASE_URL` is composed from it.
  const helpers = ["RUNTIME_DB_PASSWORD"]
  const read_ = (service) =>
    Object.keys(service.variables).filter((key) => !helpers.includes(key))
  for (const key of read_(api)) {
    assert.match(schema, new RegExp(`^\\s+${key}: z`, "m"), `api ${key}`)
  }
  assert.deepEqual(read_(worker).sort(), read_(api).sort())
  const webSchema = read("apps/web/lib/env.ts")
  for (const key of read_(web).filter((key) => key !== "PORT")) {
    assert.match(webSchema, new RegExp(`^\\s+${key}: z`, "m"), `web ${key}`)
  }
})

test("declares every variable of the example env files, or leaves it to the operator", () => {
  const { ignore } = project.variables
  const examples = {
    api: "apps/api/.env.example",
    worker: "apps/api/.env.example",
    web: "apps/web/.env.example",
  }
  for (const service of [api, worker, web]) {
    for (const key of exampleKeys(examples[service.name])) {
      const set = key in service.variables
      const left = ignored(ignore, service.name, key)
      assert.ok(
        set || left,
        `${key} is in ${examples[service.name]}, and ${FILE} neither sets it on ${service.name} nor lists it under ignore: the next apply would delete a value set by hand`
      )
      assert.ok(
        !(set && left),
        `${key} is set on ${service.name} and ignored: which of the two is it?`
      )
    }
  }
  // Railway's own switches stay settable by hand, the draining fallback among
  // them (deploy/railway/README.md).
  assert.ok(ignored(ignore, "worker", "RAILWAY_DEPLOYMENT_DRAINING_SECONDS"))
  // The key mail cannot be sent without is the operator's to paste in.
  assert.ok(ignored(ignore, "api", "RESEND_API_KEY"))
  assert.equal("RESEND_API_KEY" in api.variables, false)
})
