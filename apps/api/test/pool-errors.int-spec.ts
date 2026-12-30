import { sql } from "drizzle-orm"
import { Pool } from "pg"

import { reportConnectionErrors } from "../src/database/pool-errors.js"
import { fixtureDatabase } from "./setup/fixture-database.js"

/**
 * What `reportConnectionErrors` is for, against a real PostgreSQL: the
 * server ends a connection — as a restart ends every one of them — while
 * the pool holds it idle, and while a transaction has it checked out. Either
 * raises an `'error'` event that, unheard, is an uncaught exception: Vitest
 * fails this file on one, as Node ends a process on it. Each case then reads
 * through the same pool, which has to have replaced the connection.
 */

const logger = { error: vi.fn() }
let pool: Pool

beforeAll(() => {
  pool = new Pool({ connectionString: process.env.DATABASE_URL!, max: 2 })
  reportConnectionErrors(pool, logger)
})

beforeEach(() => {
  logger.error.mockClear()
})

afterAll(async () => {
  await pool.end()
})

/** Ends the backend serving `pid`, as the owner, the way a shutdown does. */
async function terminate(pid: number): Promise<void> {
  await fixtureDatabase().execute(sql`select pg_terminate_backend(${pid})`)
}

const LOST = "PostgreSQL connection lost; the pool opens another on demand"

it("survives PostgreSQL ending a connection that sat idle in the pool", async () => {
  const { rows } = await pool.query<{ pid: number }>(
    "select pg_backend_pid() as pid"
  )

  await terminate(rows[0]!.pid)

  await vi.waitFor(() => expect(logger.error).toHaveBeenCalledTimes(1))
  expect(logger.error).toHaveBeenCalledWith(
    expect.objectContaining({ sqlstate: "57P01" }),
    LOST
  )
  const after = await pool.query<{ pid: number }>(
    "select pg_backend_pid() as pid"
  )
  expect(after.rows[0]!.pid).not.toBe(rows[0]!.pid)
})

it("survives PostgreSQL ending a connection a transaction has checked out", async () => {
  const client = await pool.connect()
  let pid: number
  try {
    await client.query("begin")
    const { rows } = await client.query<{ pid: number }>(
      "select pg_backend_pid() as pid"
    )
    pid = rows[0]!.pid

    // Between two statements: nothing is waiting on this connection, so the
    // client's `'error'` event is the only place its loss is reported.
    await terminate(pid)

    await vi.waitFor(() => expect(logger.error).toHaveBeenCalledTimes(1))
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ sqlstate: "57P01" }),
      LOST
    )
    await expect(client.query("select 1")).rejects.toThrow()
  } finally {
    client.release()
  }

  const after = await pool.query<{ pid: number }>(
    "select pg_backend_pid() as pid"
  )
  expect(after.rows[0]!.pid).not.toBe(pid)
})
