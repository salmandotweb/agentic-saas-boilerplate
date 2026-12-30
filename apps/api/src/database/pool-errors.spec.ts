import { EventEmitter } from "node:events"

import type { Pool } from "pg"

import { reportConnectionErrors } from "./pool-errors.js"

/**
 * `reportConnectionErrors` against stand-ins for `pg`'s two emitters. What a
 * real PostgreSQL does to a real pool is in `test/pool-errors.int-spec.ts`.
 */

function aPool() {
  const pool = new EventEmitter()
  const logger = { error: vi.fn() }
  reportConnectionErrors(pool as unknown as Pool, logger)
  /** A client the pool has just opened, as `pg-pool` announces one. */
  const connect = () => {
    const client = new EventEmitter()
    pool.emit("connect", client)
    return client
  }
  return { pool, logger, connect }
}

const terminated = () =>
  Object.assign(
    new Error("terminating connection due to administrator command"),
    { code: "57P01" }
  )

describe("reportConnectionErrors", () => {
  it("hears an idle connection's error on the pool instead of letting it throw", () => {
    const { pool, logger } = aPool()

    expect(() => pool.emit("error", terminated())).not.toThrow()

    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      {
        sqlstate: "57P01",
        reason: "terminating connection due to administrator command",
      },
      "PostgreSQL connection lost; the pool opens another on demand"
    )
  })

  it("hears a checked-out client's error, which the pool does not listen for", () => {
    const { logger, connect } = aPool()
    const client = connect()

    expect(() =>
      client.emit("error", new Error("Connection terminated unexpectedly"))
    ).not.toThrow()

    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      { sqlstate: undefined, reason: "Connection terminated unexpectedly" },
      "PostgreSQL connection lost; the pool opens another on demand"
    )
  })

  it("writes one line when the client and the pool both raise the same error", () => {
    const { pool, logger, connect } = aPool()
    const client = connect()
    const error = terminated()

    client.emit("error", error)
    // What `pg-pool` does next for a client that was idle.
    pool.emit("error", Object.assign(error, { client }), client)

    expect(logger.error).toHaveBeenCalledTimes(1)
  })

  it("writes one line when a client raises what PostgreSQL said and then the socket closing", () => {
    const { logger, connect } = aPool()
    const client = connect()

    client.emit("error", terminated())
    client.emit("error", new Error("Connection terminated unexpectedly"))

    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ sqlstate: "57P01" }),
      expect.any(String)
    )
  })

  it("never writes the client `pg-pool` hangs on the error", () => {
    const { pool, logger } = aPool()

    pool.emit(
      "error",
      Object.assign(terminated(), { client: { password: "hunter2" } })
    )

    expect(JSON.stringify(logger.error.mock.calls)).not.toContain("hunter2")
  })

  it("keeps listening: every client the pool opens later is heard too", () => {
    const { logger, connect } = aPool()

    connect().emit("error", terminated())
    connect().emit("error", terminated())

    expect(logger.error).toHaveBeenCalledTimes(2)
  })
})
