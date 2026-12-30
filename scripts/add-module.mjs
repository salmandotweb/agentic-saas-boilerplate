// One command adds an optional feature to the project (ADR-013):
//
//   pnpm add:module uploads
//
// A module is a directory under `scripts/templates/modules/`: `module.mjs`,
// its manifest, and the templates of the files it owns. Installing one
// writes those files, registers the feature in every list the repository
// keeps — through the resource generator's own registrations where the
// module adds a tenant resource, and its own edits for the rest — then
// generates the migration with row-level security and refreshes the OpenAPI
// contract. Nothing is written unless every edit applies.
//
// A module is absent from the template until it is installed, so the
// template's own `pnpm verify` never runs its code: `add-module.test.mjs`
// runs every module's every edit against the repository instead, and a
// refactor that moves an anchor fails there.
//
// The pure parts are exported for `add-module.test.mjs`.
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

import {
  addMigration,
  chain,
  MIGRATIONS,
  migrationsOf,
  planOf,
  render,
  run as runIn,
  securitySql,
  writePlan,
} from "./codegen.mjs"
import { edits as resourceEdits, namesOf } from "./gen-resource.mjs"

const SELF = fileURLToPath(import.meta.url)
const ROOT = resolve(dirname(SELF), "..")

/** Where modules live: one directory each, named as the module is. */
export const MODULES = join(dirname(SELF), "templates", "modules")

const SWITCHES = {
  "--dry-run": "dryRun",
  "--list": "list",
  "--skip-migration": "skipMigration",
  "--migration-only": "migrationOnly",
  "--skip-openapi": "skipOpenapi",
  "--help": "help",
  "-h": "help",
}

/** The command line as options: one module name and the switches. */
export function argsOf(argv) {
  const args = {
    module: undefined,
    dryRun: false,
    list: false,
    skipMigration: false,
    migrationOnly: false,
    skipOpenapi: false,
    help: false,
    unknown: undefined,
  }
  for (const arg of argv) {
    if (Object.hasOwn(SWITCHES, arg)) args[SWITCHES[arg]] = true
    else if (arg.startsWith("-") || args.module !== undefined)
      args.unknown ??= arg
    else args.module = arg
  }
  return args
}

/** A module's name is its directory's: lowercase words joined by hyphens. */
export const MODULE_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/

/** Every module there is to install, by name. */
export function moduleNames(dir = MODULES) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() && existsSync(join(dir, entry.name, "module.mjs"))
    )
    .map((entry) => entry.name)
    .sort()
}

/** Why the command line cannot be run as given, or null. */
export function problemOf(args, available) {
  if (args.unknown) return `Unknown option ${args.unknown}.`
  if (args.list) return null
  if (!args.module)
    return `Name the module to add: ${available.join(", ") || "none yet"}.`
  if (!MODULE_NAME.test(args.module) || !available.includes(args.module))
    return `There is no module "${args.module}". Available: ${available.join(", ") || "none yet"}.`
  if (args.migrationOnly && args.skipMigration)
    return "--migration-only and --skip-migration ask for opposite things."
  return null
}

/**
 * Why a manifest cannot be installed, or null: what `module.mjs` must hold
 * is checked here once, so the installer and its guard read one contract.
 */
export function manifestProblem(name, manifest) {
  if (typeof manifest !== "object" || manifest === null)
    return "module.mjs has no default export"
  if (manifest.name !== name)
    return `module.mjs names itself "${manifest.name}", and its directory is "${name}"`
  if (typeof manifest.summary !== "string" || !manifest.summary.trim())
    return "module.mjs has no summary"
  if (typeof manifest.files !== "object" || manifest.files === null)
    return "module.mjs has no files"
  if (manifest.edits !== undefined && typeof manifest.edits !== "object")
    return "module.mjs's edits is not a map of path to edit"
  if (manifest.migration && !manifest.resource)
    return "module.mjs asks for a migration and names no resource to secure"
  if (!Array.isArray(manifest.env ?? []))
    return "module.mjs's env is not a list"
  return null
}

/** A module's manifest, read from its directory and checked. */
export async function loadModule(name, dir = MODULES) {
  const loaded = await import(pathToFileURL(join(dir, name, "module.mjs")).href)
  const manifest = loaded.default
  const problem = manifestProblem(name, manifest)
  if (problem) throw new Error(`${name}: ${problem}`)
  return manifest
}

/**
 * What installing a module writes: `files`, each new file's path and whole
 * text, and `edits`, each existing file's path and the edit that registers
 * the module there. A module that adds a tenant resource (`resource`) is
 * registered as one by the resource generator's own edits, shaped by the
 * manifest's `shape`; where the manifest edits the same file, its edit runs
 * after.
 */
export function partsOf(manifest, dir = MODULES) {
  const names = manifest.resource ? namesOf(manifest.resource) : {}
  const files = Object.fromEntries(
    Object.entries(manifest.files).map(([path, template]) => [
      path,
      render(readFileSync(join(dir, manifest.name, template), "utf8"), names),
    ])
  )
  const edits = manifest.resource
    ? resourceEdits(names, manifest.shape ?? {})
    : {}
  for (const [path, edit] of Object.entries(manifest.edits ?? {})) {
    edits[path] = edits[path] ? chain(edits[path], edit) : edit
  }
  return { names, files, edits }
}

/** Whether a migration so far creates `table`. */
export function hasTable(migrations, table) {
  return migrations.some((sql) => sql.includes(`CREATE TABLE "${table}"`))
}

const HELP = `Adds an optional feature to the project (ADR-013).

  pnpm add:module <name>

  --list              the modules there are to add
  --dry-run           list what would be written and stop
  --skip-migration    do not generate the migration
  --migration-only    the files are written already: generate the migration and the contract
  --skip-openapi      do not refresh apps/api/openapi.json
`

const run = (command, args) => runIn(ROOT, command, args)
const say = (text) => process.stdout.write(`${text}\n`)

async function main() {
  const args = argsOf(process.argv.slice(2))
  if (args.help) return void process.stdout.write(HELP)
  const available = moduleNames()
  const problem = problemOf(args, available)
  if (problem) {
    process.stderr.write(`${problem}\n\n${HELP}`)
    process.exit(1)
  }
  if (args.list) {
    for (const name of available) {
      say(`${name.padEnd(12)} ${(await loadModule(name)).summary}`)
    }
    return
  }

  const manifest = await loadModule(args.module)
  const { names, files, edits } = partsOf(manifest)
  const { written, exists, stale } = planOf(ROOT, files, edits)
  const installed = exists.length === Object.keys(files).length
  const migrated =
    !manifest.migration || hasTable(migrationsOf(ROOT), names.snakes)

  if (installed || args.migrationOnly) {
    if (!installed) {
      process.stderr.write(
        `${manifest.name} is not installed: run pnpm add:module ${manifest.name} first.\n`
      )
      process.exit(1)
    }
    // A run that stopped after writing — a failed build, say — is finished
    // by running it again; one that finished has nothing left to do.
    if (migrated && !args.migrationOnly) {
      return void say(`${manifest.name} is already installed.`)
    }
    if (args.dryRun) return void say("Would generate the migration.")
    return finish(manifest, names, { ...args, skipMigration: migrated })
  }
  if (exists.length > 0) {
    process.stderr.write(
      `Nothing was written. ${manifest.name} is partly here already:\n${exists.map((path) => `  ${path}`).join("\n")}\nRemove these, or restore the tree with git, and run this again.\n`
    )
    process.exit(1)
  }
  if (stale.length > 0) {
    process.stderr.write(
      `Nothing was written. These files no longer have the shape ${manifest.name} registers in:\n${stale.map((path) => `  ${path}`).join("\n")}\nUpdate scripts/templates/modules/${manifest.name}/module.mjs to match them.\n`
    )
    process.exit(1)
  }

  const paths = Object.keys(written)
  if (args.dryRun) {
    return void say(
      `Would write ${paths.length} files for ${manifest.name}:\n${paths.map((path) => `  ${path}`).join("\n")}`
    )
  }
  say(`Wrote ${paths.length} files for ${manifest.name}.`)
  writePlan(ROOT, written)
  finish(manifest, names, args)
}

/** The migration, with its security SQL, and the OpenAPI contract. */
function finish(manifest, names, args) {
  const migrate = Boolean(manifest.migration) && !args.skipMigration
  // The schema files import the workspace packages' builds, and so does the API.
  if (migrate || !args.skipOpenapi) {
    run("pnpm", ["exec", "turbo", "run", "build", "--filter=./packages/*"])
  }
  if (migrate) {
    const sql = securitySql(names, migrationsOf(ROOT))
    if (!sql) {
      throw new Error(
        `The latest item_scope in ${MIGRATIONS} is not written the way this script rebuilds it, so its new branch cannot be added safely. Generate the migration yourself (pnpm --filter api db:generate --name ${manifest.migration}), then add to it enable_tenant_rls for the table and item_scope re-created with a branch for '${names.snake}'.`
      )
    }
    const migration = addMigration(ROOT, manifest.migration, sql)
    if (!migration) {
      throw new Error(
        `drizzle-kit wrote no migration. Fix what it reported, then run pnpm add:module ${manifest.name} --migration-only.`
      )
    }
    say(`Wrote ${MIGRATIONS}/${migration}, with row-level security.`)
  }
  if (!args.skipOpenapi) {
    try {
      run("pnpm", ["--filter", "api", "openapi"])
    } catch (error) {
      // Running this again would find the module installed and stop there,
      // so the one step that is left is named.
      throw new Error(
        `${error instanceof Error ? error.message : error}\n${manifest.name}'s files${migrate ? " and migration" : ""} are written; the OpenAPI contract is not. Fix what the build reported, then run pnpm --filter api openapi.`,
        { cause: error }
      )
    }
  }

  say(
    [
      "",
      `${manifest.name} is in. Next:`,
      ...(manifest.migration && args.skipMigration && !args.migrationOnly
        ? [
            `  pnpm add:module ${manifest.name} --migration-only   its migration, with row-level security`,
          ]
        : []),
      ...(manifest.next ?? []).map((line) => `  ${line}`),
      "",
    ].join("\n")
  )
}

if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : error}\n`)
    process.exit(1)
  })
}
