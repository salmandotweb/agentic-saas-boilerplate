import { EventEmitter } from "node:events"

import { reportQueueErrors } from "./queue-errors.js"

describe("reportQueueErrors", () => {
  it("writes a Queue's or a Worker's error as one structured line", () => {
    const source = new EventEmitter()
    const logger = { error: vi.fn() }
    reportQueueErrors(source, { queue: "mail", side: "consumer" }, logger)
    const error = new Error("Connection terminated unexpectedly")

    expect(() => source.emit("error", error)).not.toThrow()

    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      {
        queue: "mail",
        side: "consumer",
        type: "Error",
        sqlstate: undefined,
        reason: "Connection terminated unexpectedly",
      },
      "queue backend error"
    )
  })

  it("names the SQLSTATE PostgreSQL closed the connection with", () => {
    const source = new EventEmitter()
    const logger = { error: vi.fn() }
    reportQueueErrors(source, { queue: "chat", side: "producer" }, logger)
    const shutdown = Object.assign(
      new Error("terminating connection due to administrator command"),
      { code: "57P01", severity: "FATAL" }
    )

    source.emit("error", shutdown)

    expect(logger.error.mock.calls[0]![0]).toMatchObject({ sqlstate: "57P01" })
  })

  it("never writes the client pg-pool hangs on the error", () => {
    const source = new EventEmitter()
    const logger = { error: vi.fn() }
    reportQueueErrors(source, { queue: "mail", side: "producer" }, logger)
    const client = {
      host: "db.internal",
      user: "acme_runtime",
      database: "acme",
      secretKey: 123456,
    }

    source.emit(
      "error",
      Object.assign(new Error("Connection terminated unexpectedly"), { client })
    )

    const line = JSON.stringify(logger.error.mock.calls[0])
    for (const value of ["db.internal", "acme_runtime", "123456"]) {
      expect(line).not.toContain(value)
    }
  })
})
