import assert from "node:assert/strict"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

import {
  argsOf,
  hasTable,
  loadModule,
  manifestProblem,
  MODULE_NAME,
  moduleNames,
  MODULES,
  partsOf,
  problemOf,
} from "./add-module.mjs"
import {
  chain,
  migrationsOf,
  planOf,
  replaced,
  securitySql,
} from "./codegen.mjs"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const read = (path) => readFileSync(join(ROOT, path), "utf8")

/**
 * Where an environment variable lives (`.agents/skills/add-env-var`), and
 * the Railway file, which has to set it or leave it to the operator.
 */
const ENV_PLACES = [
  "apps/api/src/config/env.ts",
  "apps/api/.env.example",
  "docs/architecture/00-registry.md",
  "turbo.json",
  "deploy/railway/README.md",
  ".railway/railway.ts",
]

/** The two that may name a family once (`STORAGE_*`), each in its own quotes. */
const FAMILY_QUOTES = {
  "deploy/railway/README.md": "`",
  ".railway/railway.ts": '"',
}

test("reads one module name and its switches", () => {
  assert.deepEqual(argsOf(["uploads", "--dry-run"]), {
    module: "uploads",
    dryRun: true,
    list: false,
    skipMigration: false,
    migrationOnly: false,
    skipOpenapi: false,
    help: false,
    unknown: undefined,
  })
  assert.equal(argsOf(["--list"]).list, true)
  assert.equal(argsOf(["-h"]).help, true)
  assert.equal(argsOf(["uploads", "--nope"]).unknown, "--nope")
  // One module a run: a second name is not silently dropped.
  assert.equal(argsOf(["uploads", "search"]).unknown, "search")
})

test("refuses a command line it cannot run, and says why", () => {
  const problem = (argv, available = ["uploads"]) =>
    problemOf(argsOf(argv), available)
  assert.match(problem([]), /Name the module to add: uploads\./)
  assert.match(problem([], []), /none yet/)
  assert.match(problem(["--nope"]), /Unknown option --nope/)
  assert.match(problem(["search"]), /There is no module "search"/)
  // A name is a directory's: nothing that walks out of the modules folder.
  assert.match(problem(["../uploads"]), /There is no module/)
  assert.match(
    problem(["uploads", "--migration-only", "--skip-migration"]),
    /opposite things/
  )
  assert.equal(problem(["--list"]), null)
  assert.equal(problem(["uploads"]), null)
  assert.equal(problem(["uploads", "--dry-run"]), null)
})

test("holds a manifest to its contract", () => {
  const good = { name: "notes", summary: "Notes.", files: {} }
  assert.equal(manifestProblem("notes", good), null)
  assert.match(manifestProblem("notes", undefined), /no default export/)
  assert.match(
    manifestProblem("notes", { ...good, name: "other" }),
    /names itself "other"/
  )
  assert.match(manifestProblem("notes", { ...good, summary: " " }), /summary/)
  assert.match(
    manifestProblem("notes", { ...good, files: undefined }),
    /no files/
  )
  assert.match(manifestProblem("notes", { ...good, edits: "x" }), /edits/)
  assert.match(manifestProblem("notes", { ...good, env: "A" }), /env/)
  // A migration is a tenant table's: without the resource there is nothing
  // to give row-level security to.
  assert.match(
    manifestProblem("notes", { ...good, migration: "add_notes" }),
    /names no resource/
  )
  assert.equal(
    manifestProblem("notes", {
      ...good,
      migration: "add_notes",
      resource: { name: "note" },
    }),
    null
  )
})

test("lists the modules there are, each a directory with a manifest", () => {
  const dir = mkdtempSync(join(tmpdir(), "modules-"))
  try {
    mkdirSync(join(dir, "search"))
    writeFileSync(join(dir, "search", "module.mjs"), "export default {}\n")
    mkdirSync(join(dir, "drafts"))
    writeFileSync(join(dir, "README.md"), "")
    assert.deepEqual(moduleNames(dir), ["search"])
    assert.deepEqual(moduleNames(join(dir, "nowhere")), [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  assert.ok(moduleNames().includes("uploads"))
  for (const name of moduleNames()) assert.match(name, MODULE_NAME)
})

test("knows a table's migration when it sees one", () => {
  const migrations = ['CREATE TABLE "projects" (\n\t"id" uuid\n);']
  assert.equal(hasTable(migrations, "projects"), true)
  assert.equal(hasTable(migrations, "project"), false)
  assert.equal(hasTable([], "projects"), false)
})

test("applies edits in turn, and stops at the first that finds nothing", () => {
  const add = (word) => (text) => `${text} ${word}`
  assert.equal(chain(add("b"), add("c"))("a"), "a b c")
  assert.equal(chain(add("b"), () => null, add("c"))("a"), null)
  assert.equal(replaced("a b", /b/, "c"), "a c")
  assert.equal(replaced("a b", /x/, "c"), null)
  // A replacement that changes nothing registered nothing.
  assert.equal(replaced("a b", /b/, "b"), null)
})

test("plans a run without writing, naming what is in the way", () => {
  const root = mkdtempSync(join(tmpdir(), "plan-"))
  try {
    writeFileSync(join(root, "list.txt"), "one\n")
    writeFileSync(join(root, "taken.txt"), "here\n")
    const plan = planOf(
      root,
      { "new.txt": "new\n", "taken.txt": "again\n" },
      {
        "list.txt": (text) => `${text}two\n`,
        "moved.txt": (text) => text,
        "taken.txt": () => null,
      }
    )
    assert.deepEqual(plan.written, {
      "new.txt": "new\n",
      "list.txt": "one\ntwo\n",
    })
    assert.deepEqual(plan.exists, ["taken.txt"])
    // An edit whose file is gone is as stale as one whose anchor is.
    assert.deepEqual(plan.stale, ["moved.txt", "taken.txt"])
    assert.equal(readFileSync(join(root, "list.txt"), "utf8"), "one\n")
    assert.equal(existsSync(join(root, "new.txt")), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

// —— every module there is ————————————————————————————————————————————————

const modules = await Promise.all(
  moduleNames().map(async (name) => {
    const manifest = await loadModule(name)
    return { name, manifest, ...partsOf(manifest) }
  })
)

test("every module's manifest names templates that are there, and uses each one", () => {
  for (const { name, manifest } of modules) {
    const shipped = readdirSync(join(MODULES, name))
      .filter((file) => file !== "module.mjs")
      .sort()
    assert.deepEqual(
      [...new Set(Object.values(manifest.files))].sort(),
      shipped,
      `${name}: its templates and its files disagree`
    )
    assert.equal(
      new Set(Object.values(manifest.files)).size,
      Object.keys(manifest.files).length,
      `${name}: one template is written to two paths`
    )
  }
})

test("every module's templates render with nothing left to fill in", () => {
  for (const { name, files } of modules) {
    for (const [path, text] of Object.entries(files)) {
      assert.doesNotMatch(text, /__[A-Za-z]+__/, `${name}: ${path}`)
      assert.ok(text.trim().length > 0, `${name}: ${path} is empty`)
      assert.ok(text.endsWith("\n"), `${name}: ${path} has no final newline`)
      // A file is written inside the repository, never beside it.
      assert.doesNotMatch(path, /^(?:\/|[A-Za-z]:)|\.\./, `${name}: ${path}`)
    }
  }
})

test("every module documents itself", () => {
  for (const { name, files } of modules) {
    assert.ok(
      Object.hasOwn(files, `docs/modules/${name}.md`),
      `${name}: no docs/modules/${name}.md`
    )
  }
})

// The drift guard: each edit runs against the file as the repository has it.
// A module is not installed in the template, so nothing else exercises its
// edits; a refactor that moves or renames what one looks for fails here,
// rather than on the first `pnpm add:module` after it.
test("every module registers in every list the repository keeps", () => {
  for (const { name, edits } of modules) {
    for (const [path, edit] of Object.entries(edits)) {
      assert.ok(existsSync(join(ROOT, path)), `${name}: ${path} is gone`)
      const before = read(path)
      const after = edit(before)
      assert.notEqual(
        after,
        null,
        `${name}: ${path} no longer has the shape it edits`
      )
      assert.ok(after.length > before.length, `${name}: ${path}`)
    }
  }
})

test("a module's tenant table is registered as one, and its files are the ones registered", () => {
  for (const { name, manifest, names, files, edits } of modules) {
    if (!manifest.resource) continue
    // What the resource's registrations point at is among the files written.
    for (const path of [
      `apps/api/src/database/schema/${names.kebabs}.ts`,
      `apps/api/src/modules/${names.kebabs}/${names.kebabs}.module.ts`,
      `packages/shared/src/schemas/${names.kebab}.ts`,
    ]) {
      assert.ok(Object.hasOwn(files, path), `${name}: no ${path}`)
    }
    const schema = files[`apps/api/src/database/schema/${names.kebabs}.ts`]
    assert.match(schema, /workspaceId: uuid\(\)\.notNull\(\)/, name)
    assert.match(
      schema,
      new RegExp(
        `export const ${names.camels} = pgTable\\(\\s*"${names.snakes}"`
      ),
      name
    )
    // Row-level security and the item_scope branch, from the migrations as
    // they stand: the installer refuses to write a migration without them.
    assert.ok(manifest.migration, `${name}: a table and no migration`)
    const sql = securitySql(names, migrationsOf(ROOT))
    assert.notEqual(sql, null, `${name}: item_scope cannot be rebuilt`)
    assert.ok(sql.includes(`enable_tenant_rls('public.${names.snakes}')`))
    assert.ok(sql.includes(`item_kind = '${names.snake}'`))
    // The isolation suite gets its row, and the role walk its item.
    const rls = "apps/api/test/row-level-security.int-spec.ts"
    assert.match(
      edits[rls](read(rls)),
      new RegExp(`\\n {2}${names.snakes}: \\(db, home\\) =>\\n`),
      name
    )
    const walk = "apps/api/test/role-floors.e2e-spec.ts"
    assert.ok(
      edits[walk](read(walk)).includes(
        `${names.camel}Id: (staffed) => staffed.${names.camel}(),`
      ),
      name
    )
    // An audit payload names the row by its id, and nothing else is added.
    const audit = "apps/api/src/modules/audit/dto/audit-event.dto.ts"
    assert.ok(
      edits[audit](read(audit)).includes(
        `${names.snake}_id: ID_PREFIXES.${names.camel},`
      ),
      name
    )
  }
})

test("a module's environment variables land in every place one lives", () => {
  for (const { name, manifest, edits } of modules) {
    const keys = manifest.env ?? []
    if (keys.length === 0) continue
    for (const path of ENV_PLACES) {
      assert.ok(edits[path], `${name}: ${path} is not edited`)
      const before = read(path)
      const after = edits[path](before)
      for (const key of keys) {
        // The deployment's two may name a family once (`STORAGE_*`).
        const quote = FAMILY_QUOTES[path]
        const family = `${quote}${/^[A-Z0-9]+/.exec(key)[0]}_*${quote}`
        const named = (text) =>
          text.includes(key) || (quote !== undefined && text.includes(family))
        assert.ok(named(after), `${name}: ${key} is not in ${path}`)
      }
    }
    const turbo = JSON.parse(edits["turbo.json"](read("turbo.json")))
    for (const key of keys) assert.ok(turbo.globalEnv.includes(key), key)
    // Optional, every one: an unset key switches the feature off, and the
    // example shows it commented out so `env:init` adds nothing.
    const schema = edits[ENV_PLACES[0]](read(ENV_PLACES[0]))
    const example = edits[ENV_PLACES[1]](read(ENV_PLACES[1]))
    for (const key of keys) {
      assert.match(
        schema,
        new RegExp(
          `\\n {4}${key}: z[^\\n]*(?:\\n {6}[^\\n]*)*\\.optional\\(\\),`
        ),
        `${name}: ${key} is not optional`
      )
      assert.match(example, new RegExp(`^# ${key}=`, "m"), `${name}: ${key}`)
      assert.doesNotMatch(example, new RegExp(`^${key}=`, "m"), key)
    }
    // The suites run with the provider unset, whatever a developer's file says.
    const setup = "apps/api/test/setup/worker-database.ts"
    assert.ok(edits[setup], `${name}: ${setup} does not blank its keys`)
    const blanked = edits[setup](read(setup))
    for (const key of keys) assert.ok(blanked.includes(`"${key}",`), key)
  }
})

// —— uploads ——————————————————————————————————————————————————————————————

const uploads = modules.find(({ name }) => name === "uploads")
const edited = (path) => uploads.edits[path](read(path))

test("uploads: the resource's registrations and the module's own share a file", () => {
  const registry = edited("docs/architecture/00-registry.md")
  // The generator's rows…
  assert.match(registry, /\| Upload \| `uploads` \| `upl_` \| yes \|/)
  assert.match(registry, /`upload:read` \(`viewer`\)/)
  assert.match(
    registry,
    /`upload\.created`, `upload\.deleted`\s*\| `enums\.ts`/
  )
  // …its routes, which are the module's, not the generated five…
  for (const route of [
    "| `GET` | `/workspaces/:workspaceId/uploads` | session | viewer |",
    "| `POST` | `/workspaces/:workspaceId/uploads` | session | member |",
    "| `GET` | `/uploads/:uploadId` | session | viewer |",
    "| `POST` | `/uploads/:uploadId/confirm` | session | member |",
    "| `GET` | `/uploads/:uploadId/download` | session | viewer |",
    "| `DELETE` | `/uploads/:uploadId` | session | member |",
  ]) {
    assert.ok(registry.includes(route), route)
  }
  assert.ok(!registry.includes("`PATCH` | `/uploads/:uploadId`"))
  // …and the module's own: its variables and its plan limit.
  assert.match(registry, /\| `STORAGE_ENDPOINT` \| api \|/)
  assert.match(
    registry,
    /\nPlan limits \(`PLAN_LIMITS`[^\n]*(?:\n[^\n]+)*\n`storageMb` is megabytes/
  )
})

test("uploads: the plan's storage limit is in every list of plan limits", () => {
  const plans = edited("packages/shared/src/constants/plans.ts")
  assert.match(
    plans,
    /export interface PlanLimits \{[\s\S]*?\n {2}storageMb: number \| null\n\}/
  )
  assert.match(plans, /\bfree: \{[^}]*storageMb: 100,\s*\}/)
  assert.match(plans, /\bpro: \{[^}]*storageMb: 10_000,\s*\}/)
  assert.match(plans, /\benterprise: \{[^}]*storageMb: null,\s*\}/)
  // The interface and the three plans, and nothing else: counted as what the
  // edit adds, so this holds in a project that has the module too.
  const count = (text) => text.match(/storageMb: /g)?.length ?? 0
  assert.equal(
    count(plans) - count(read("packages/shared/src/constants/plans.ts")),
    4
  )

  const matrix = edited("packages/shared/src/constants/plans.test.ts")
  assert.match(matrix, /free: \{\s*limits: \{[^}]*storageMb: 100,\s*\}/)
  assert.match(matrix, /pro: \{\s*limits: \{[^}]*storageMb: 10_000,\s*\}/)
  assert.match(matrix, /enterprise: \{\s*limits: \{[^}]*storageMb: null,\s*\}/)
  assert.match(matrix, /const LIMIT_KEYS = \[[^\]]*"storageMb",\s*\] as const/)

  assert.match(
    edited("packages/shared/src/types/problem.ts"),
    /export const COUNTED_LIMITS = \[[^\]]*"storageMb",\s*\] as const/
  )
  assert.match(
    edited("packages/shared/src/schemas/user.ts"),
    /const planLimitsSchema = z\.strictObject\(\{[^}]*storageMb: limitSchema,\s*\}\)/
  )
  const api = edited("apps/api/src/modules/workspaces/core/plan-limits.ts")
  assert.match(
    api,
    /const NOUNS: [^=]*= \{[^}]*storageMb: "MB of file storage",\s*\}/
  )
  assert.match(api, /storageMb: \(current\) => `stores \$\{current\} MB`,\s*\}/)
  const notice = edited("apps/web/components/plan-limit-notice.tsx")
  assert.match(
    notice,
    /const NOUNS: [^=]*= \{[^}]*storageMb: "MB of file storage",\s*\}/
  )
  assert.match(
    notice,
    /const TITLES: [^=]*= \{[^}]*storageMb: "Storage limit reached",\s*\}/
  )
  const fixtures = edited("apps/web/features/auth/fixtures.ts")
  assert.match(fixtures, /const freeLimits: [^=]*= \{[^}]*storageMb: 100,\s*\}/)
  assert.match(
    fixtures,
    /const proLimits: [^=]*= \{[^}]*storageMb: 10_000,\s*\}/
  )
  assert.match(
    edited("apps/web/features/marketing/content.ts"),
    /storageMb: \{\s*one: "MB of file storage",[^}]*unlimited: "Unlimited file storage",\s*\},\s*\}/
  )
})

test("uploads: its five variables are schema keys, set together or not at all", () => {
  const env = edited("apps/api/src/config/env.ts")
  const keys = env.indexOf("\n    STORAGE_ENDPOINT: z")
  const closes = env.indexOf("\n  })\n", keys)
  const refine = env.indexOf("Set all five STORAGE_* variables together")
  const declared = env.indexOf("\nexport type Env = z.infer<typeof envSchema>")
  // The keys are the schema object's last, the rule is its last refinement.
  assert.ok(keys > 0 && closes > keys, "the keys are not inside the schema")
  assert.ok(
    env.indexOf("\n    STORAGE_SECRET_ACCESS_KEY: z") < closes,
    "a key is outside the schema"
  )
  assert.ok(refine > closes && refine < declared, "the rule is misplaced")
  assert.match(env, /\n {2}\)\n\nexport type Env = z\.infer<typeof envSchema>/)
  // Storage is reached through OutboundHttp, which is https only.
  assert.match(env, /STORAGE_ENDPOINT: z\.url\(\{ protocol: \/\^https\$\/ \}\)/)
})

test("uploads: the suites that name routes and providers name its own", () => {
  const walk = edited("apps/api/test/role-floors.e2e-spec.ts")
  assert.match(
    walk,
    /import \{[^}]*\buploads\b[^}]*\} from "\.\.\/src\/database\/schema\/index\.js"/
  )
  assert.match(walk, /\n {2}upload\(\): Promise<string> \{\n/)
  assert.match(walk, /"post \/workspaces\/:workspaceId\/uploads": \(\) => \(\{/)
  // Storage is unset in the suites: the floor admits, the provider is missing.
  for (const route of [
    "post /workspaces/:workspaceId/uploads",
    "post /uploads/:uploadId/confirm",
    "get /uploads/:uploadId/download",
  ]) {
    assert.match(
      walk,
      new RegExp(
        `const OUTCOMES: [\\s\\S]*"${route}": \\{[^}]*\\{ status: 409, code: "provider_unavailable" \\}`
      ),
      route
    )
  }
  assert.match(
    edited("apps/api/test/setup/worker-database.ts"),
    /for \(const name of \[[^\]]*"STORAGE_SECRET_ACCESS_KEY",\s*\]\) \{/
  )
  assert.match(
    edited("apps/api/src/common/idempotency/idempotent-routes.spec.ts"),
    /const UNKEYED: [^=]*= \{[\s\S]*"post \/workspaces\/:workspaceId\/uploads":\s*"[^"]+",\s*\}/
  )
  const rls = edited("apps/api/test/row-level-security.int-spec.ts")
  assert.match(
    rls,
    /uploads: \(db, home\) =>\s*db\.insert\(schema\.uploads\)\.values\(\{\s*workspaceId: home\.workspaceId,\s*name: "isolated\.pdf",\s*contentType: "application\/pdf",\s*sizeBytes: 1024,/
  )
})

test("uploads: storage is signed here and called through OutboundHttp, with no SDK", () => {
  const api = Object.entries(uploads.files).filter(([path]) =>
    path.startsWith("apps/api/src/")
  )
  for (const [path, text] of api) {
    assert.doesNotMatch(
      text,
      /from "(?:@aws-sdk\/[^"]+|aws4|minio|node:https?|node:http2)"/,
      path
    )
    assert.doesNotMatch(text, /\bfetch\(/, path)
    assert.doesNotMatch(text, /process\.env/, path)
  }
  const client = uploads.files["apps/api/src/modules/uploads/storage.client.ts"]
  assert.match(client, /this\.http\.request\(/)
  assert.match(client, /import \{ presign \} from "\.\/core\/presign\.js"/)
  // Only the repository reads the table.
  for (const [path, text] of api) {
    if (path.endsWith(".repository.ts") || path.includes("/database/")) continue
    assert.doesNotMatch(
      text,
      /^\s+uploads,\n\} from ".*schema\/index\.js"/m,
      path
    )
  }
  // An audit payload is the row's id, and nothing a person typed.
  const service =
    uploads.files["apps/api/src/modules/uploads/uploads.service.ts"]
  assert.equal(service.match(/payload: \{[^}]*\}/g).length, 1)
  assert.match(service, /payload: \{ upload_id: row\.id \}/)
})

test("uploads: a presigned link's credentials join the names the logs censor", () => {
  const scrub = edited("packages/shared/src/logging/scrub-url.ts")
  const list =
    /export const SENSITIVE_QUERY_NAMES = \[([^\]]*)\] as const/.exec(scrub)[1]
  const names = [...list.matchAll(/"([^"]+)"/g)].map((match) => match[1])
  for (const name of [
    "x-amz-credential",
    "x-amz-security-token",
    "x-amz-signature",
  ]) {
    assert.ok(names.includes(name), `${name} is not censored`)
  }
  // The scrubber lowers a name before it looks it up.
  assert.deepEqual(
    names,
    names.map((name) => name.toLowerCase())
  )
  // What was censored before still is.
  for (const name of ["signature", "token", "key"]) {
    assert.ok(names.includes(name), name)
  }
})
