import { drizzle } from "drizzle-orm/node-postgres"
import { Pool } from "pg"
import { afterAll } from "vitest"

import type { Database } from "../../src/database/database.types.js"
import * as schema from "../../src/database/schema/index.js"

let pool: Pool | undefined
let db: Database | undefined

/** Owner-only fixture setup and assertions; application pools stay under RLS. */
export function fixtureDatabase(): Database {
  if (!db) {
    const url = process.env.DATABASE_MIGRATION_URL
    if (!url || !/_test_\d+$/.test(new URL(url).pathname)) {
      throw new Error(
        "Fixture database requires a provisioned worker test database"
      )
    }
    pool = new Pool({ connectionString: url, max: 2 })
    db = drizzle({ client: pool, schema, casing: "snake_case" })
  }
  return db
}

afterAll(async () => {
  await pool?.end()
})
