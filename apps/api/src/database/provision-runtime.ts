import { Client } from "pg"
import { pino } from "pino"

import { lineOptions } from "../telemetry/line-options.js"

import { databaseConfig } from "./database.config.js"
import { pgErrorOf } from "./pg-errors.js"
import { runtimeLoginPassword } from "./runtime-login.js"

// One-time local bootstrap; deployment secret management supplies these URLs
// directly. Neither credential or password is ever written to the terminal.
for (const file of [".env.local", ".env"]) {
  try {
    process.loadEnvFile(file)
  } catch {
    /* Environment-only deployments. */
  }
}
const logger = pino(lineOptions("api", "info"))
const ownerUrl = process.env.DATABASE_MIGRATION_URL
// Refuses, without quoting either URL, one it cannot read or that is not the
// runtime role's own login to the owner's database (`runtime-login.ts`).
const password = runtimeLoginPassword(process.env.DATABASE_URL, ownerUrl)
const client = new Client({ connectionString: ownerUrl })
try {
  await client.connect()
  const { rows } = await client.query<{ command: string }>(
    "select format('alter role %I password %L', $1::text, $2::text) as command",
    [databaseConfig.runtimeRole, password]
  )
  await client.query(rows[0]!.command)
  logger.info("Runtime login configured")
} catch (error) {
  // The statement that failed holds the password, so the line carries the
  // failure's code and never its message.
  const sqlstate = pgErrorOf(error)?.code
  logger.error(
    sqlstate
      ? { sqlstate }
      : { error_code: (error as NodeJS.ErrnoException | null)?.code },
    "Runtime login setup failed; apply owner migrations first"
  )
  process.exitCode = 1
} finally {
  await client.end()
}
