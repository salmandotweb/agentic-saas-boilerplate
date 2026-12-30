import { fileURLToPath } from "node:url"
import { randomBytes } from "node:crypto"

import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import { Client } from "pg"
import type { TestProject } from "vitest/node"
import { databaseConfig } from "../../src/database/database.config.js"
import { migrateQueues } from "../../src/database/migrate-queues.js"

import {
  configuredDatabaseUrl,
  databaseNameOf,
  E2E_DATABASES_LOCK,
  E2E_WORKERS,
  onDatabase,
  testDatabaseName,
} from "./test-databases.js"

const MIGRATIONS = fileURLToPath(new URL("../../drizzle", import.meta.url))

/**
 * Vitest's global setup for `vitest.config.e2e.ts`: migrates a template
 * database from `apps/api/drizzle` and copies it once per worker, then drops
 * them all when the run ends (architecture 08). A database left behind by a
 * run that was killed is dropped by the next one before it is made again.
 */
export default async function setup(
  project: TestProject
): Promise<() => Promise<void>> {
  const server = configuredDatabaseUrl()
  const base = databaseNameOf(server)
  const template = testDatabaseName(base, "template")
  const workers = Array.from({ length: E2E_WORKERS }, (_, index) =>
    testDatabaseName(base, String(index + 1))
  )

  const admin = new Client({ connectionString: server.toString() })
  const runtimeRole = `${base}_test_runtime`
  const runtimePassword = randomBytes(32).toString("hex")
  await admin.connect()
  try {
    // Released when `admin` disconnects, a killed run's included.
    await admin.query("select pg_advisory_lock(hashtext($1))", [
      E2E_DATABASES_LOCK,
    ])
    await dropDatabase(admin, template)
    await admin.query(`create database ${quoted(template)}`)
    await migrateDatabase(onDatabase(server, template))
    // A separate login, not a privileged login with SET ROLE: every request
    // and worker in these suites uses the same privilege boundary as production.
    await admin.query(
      `do $$ begin if not exists (select 1 from pg_roles where rolname = '${runtimeRole}') then create role ${quoted(runtimeRole)} login nosuperuser nocreatedb nocreaterole nobypassrls; end if; end $$`
    )
    await admin.query(
      `grant ${quoted(databaseConfig.runtimeRole)} to ${quoted(runtimeRole)}`
    )
    await admin.query(
      `alter role ${quoted(runtimeRole)} password '${runtimePassword}'`
    )
    for (const name of workers) {
      await dropDatabase(admin, name)
      await admin.query(
        `create database ${quoted(name)} template ${quoted(template)}`
      )
    }
  } catch (error) {
    await admin.end()
    throw error
  }

  project.provide(
    "e2eDatabaseUrls",
    workers.map((name) => onDatabase(server, name))
  )
  const runtimeServer = new URL(server)
  runtimeServer.username = runtimeRole
  runtimeServer.password = runtimePassword
  project.provide(
    "e2eRuntimeUrls",
    workers.map((name) => onDatabase(runtimeServer, name))
  )

  return async () => {
    try {
      for (const name of [...workers, template]) {
        await dropDatabase(admin, name)
      }
      await admin.query(`drop role ${quoted(runtimeRole)}`)
    } finally {
      await admin.end()
    }
  }
}

async function migrateDatabase(connectionString: string): Promise<void> {
  const client = new Client({ connectionString })
  await client.connect()
  try {
    await migrate(drizzle({ client }), { migrationsFolder: MIGRATIONS })
    // Reapplying every migration must be a no-op, the hand-written SQL
    // included.
    await migrate(drizzle({ client }), { migrationsFolder: MIGRATIONS })
    await migrateQueues(client)
  } finally {
    await client.end()
  }
}

/** `with (force)` ends whatever a crashed run left connected to it. */
async function dropDatabase(admin: Client, name: string): Promise<void> {
  await admin.query(`drop database if exists ${quoted(name)} with (force)`)
}

/** Names come from `testDatabaseName`, already held to `[a-z0-9_]`. */
function quoted(name: string): string {
  return `"${name}"`
}
