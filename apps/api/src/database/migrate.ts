// Programmatic migration runner for production (no drizzle-kit needed).
// Usage: DATABASE_MIGRATION_URL=... node dist/database/migrate.js

import path from "node:path"
import { fileURLToPath } from "node:url"

import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import { Pool } from "pg"
import { pino } from "pino"

import { lineOptions } from "../telemetry/line-options.js"

import { databaseConfig } from "./database.config.js"
import { migrateQueues } from "./migrate-queues.js"

// Nest has not booted, so the line goes through pino directly, shaped and
// redacted as every other line is (scope 10: no `console` in either app).
const logger = pino(lineOptions("api", "info"))

for (const file of [".env.local", ".env"]) {
  try {
    process.loadEnvFile(file)
  } catch {
    /* Environment-only deployments. */
  }
}
const connectionString = process.env.DATABASE_MIGRATION_URL
if (!connectionString) {
  throw new Error(
    "DATABASE_MIGRATION_URL is not set (the table owner's connection)"
  )
}

// Works from both src/ and dist/: <package root>/drizzle
const migrationsFolder = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../drizzle"
)

const pool = new Pool({ connectionString })
try {
  const client = await pool.connect()
  try {
    // The API and worker pre-deploy steps may overlap. Hold the lock on the
    // same session Drizzle migrates on until its transaction has finished.
    await client.query("select pg_advisory_lock(hashtext($1))", [
      databaseConfig.migrationLockKey,
    ])
    try {
      await migrate(drizzle({ client }), { migrationsFolder })
      await migrateQueues(client)
      logger.info({ migrations_folder: migrationsFolder }, "migrations applied")
    } finally {
      await client.query("select pg_advisory_unlock(hashtext($1))", [
        databaseConfig.migrationLockKey,
      ])
    }
  } finally {
    client.release()
  }
} finally {
  await pool.end()
}
