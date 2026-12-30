import { Test } from "@nestjs/testing"
import type { Pool } from "pg"

import { DatabaseModule } from "./database.module.js"
import {
  DATABASE,
  DATABASE_READY,
  PG_POOL,
} from "./inject-database.decorator.js"
import { NO_DATABASE, withoutDatabase } from "./without-database.js"

/**
 * `DatabaseModule` alone, with no `ConfigModule`: the real pool provider
 * could not even be built here, so a module that compiles is one whose pool
 * was replaced and whose boot check never ran.
 */
async function compiled() {
  return withoutDatabase(
    Test.createTestingModule({ imports: [DatabaseModule] })
  ).compile()
}

describe("withoutDatabase", () => {
  it("builds the database module without a database to wait for", async () => {
    const fixture = await compiled()

    expect(fixture.get(DATABASE_READY)).toBe(true)
    expect(fixture.get(DATABASE)).toBeDefined()
    await fixture.close()
  })

  it("refuses every statement, so nothing the boot check guards is reachable", async () => {
    const fixture = await compiled()
    const pool = fixture.get<Pool>(PG_POOL)

    await expect(pool.query("select 1")).rejects.toThrow(NO_DATABASE)
    await expect(pool.connect()).rejects.toThrow(NO_DATABASE)
    await fixture.close()
  })

  it("closes with the application", async () => {
    const fixture = await compiled()
    await fixture.init()

    await expect(fixture.close()).resolves.toBeUndefined()
  })
})
