import { existsSync, readFileSync } from "node:fs"
import { parseEnv } from "node:util"

/**
 * One database per Vitest worker for the e2e and integration suites
 * (architecture 08 § Fixtures and seed). The global
 * setup (`global-setup.ts`) migrates a template from `apps/api/drizzle` and
 * copies it once per worker; each worker's setup file
 * (`worker-database.ts`) points `DATABASE_URL` at its own copy before a spec
 * boots Nest. Two suites running at once never share a table, a lock or
 * BullMQ's `bullmq` schema, which each copy creates for itself on first
 * connect (`queue.module.ts`). A copy lasts the whole run, so the files one
 * worker runs in turn share it: a spec reads only the rows it made.
 */

/**
 * Workers in `vitest.config.e2e.ts`, and so databases. Each booted app holds
 * a pool of 10 (`database.config.ts`) and BullMQ a few connections per
 * queue, so four stays well inside PostgreSQL's default 100.
 */
export const E2E_WORKERS = 4

/**
 * Held for the whole run by the connection that made the databases, so a
 * second run on the same server waits rather than dropping the first one's.
 */
export const E2E_DATABASES_LOCK = "acme:e2e-databases"

declare module "vitest" {
  export interface ProvidedContext {
    /** `DATABASE_URL` for each worker, `VITEST_POOL_ID` 1 first. */
    e2eDatabaseUrls: string[]
    e2eRuntimeUrls: string[]
  }
}

/**
 * The server the suites run against: `DATABASE_URL` from the environment
 * (CI), else from `.env.local` or `.env` in `apps/api`, in the order
 * `ConfigModule` reads them. Its database is only where the setup connects
 * to create the others; no suite writes to it.
 */
export function configuredDatabaseUrl(): URL {
  const fromEnvironment =
    process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_URL
  if (fromEnvironment) return new URL(fromEnvironment)
  for (const file of [".env.local", ".env"]) {
    if (!existsSync(file)) continue
    const config = parseEnv(readFileSync(file, "utf8"))
    const value = config.DATABASE_MIGRATION_URL ?? config.DATABASE_URL
    if (value) return new URL(value)
  }
  throw new Error(
    "DATABASE_URL is not set: export it or copy apps/api/.env.example to .env (pnpm env:init)."
  )
}

const DATABASE_NAME = /^[a-z_][a-z0-9_]{0,40}$/

/** The configured database's name, checked before it names others. */
export function databaseNameOf(server: URL): string {
  const name = decodeURIComponent(server.pathname.replace(/^\//, ""))
  if (!DATABASE_NAME.test(name)) {
    throw new Error(
      `The database in DATABASE_URL ("${name}") must be lowercase letters, digits and underscores to name the test databases after it.`
    )
  }
  return name
}

/** `acme_test_template`, `acme_test_1`, … for `acme`. */
export function testDatabaseName(base: string, suffix: string): string {
  return `${base}_test_${suffix}`
}

/** The same server and credentials, another database. */
export function onDatabase(server: URL, name: string): string {
  const url = new URL(server)
  url.pathname = `/${name}`
  return url.toString()
}
