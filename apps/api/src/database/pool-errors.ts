import type { Logger } from "@nestjs/common"
import type { Pool, PoolClient } from "pg"

import { pgErrorOf } from "./pg-errors.js"

/**
 * Keeps a lost connection from ending the process.
 *
 * `pg` reports a connection that dies outside a statement's own promise —
 * PostgreSQL restarting, a failover, a proxy closing a socket — as an
 * `'error'` event, and Node turns an `'error'` event nobody listens for into
 * an uncaught exception. Two emitters raise it, and a PostgreSQL restart
 * reaches both at once:
 *
 * - the pool, for a connection that sat idle in it;
 * - a checked-out client, from which the pool has taken its own listener
 *   away. Every tenant transaction holds one for as long as it is open.
 *
 * Being heard is all either needs. The pool has already dropped an idle
 * connection, drops a checked-out one when it is released, and opens another
 * on demand; a statement that was running fails on its own promise, and the
 * request or job it belongs to reports that failure itself.
 *
 * The line carries the SQLSTATE and the driver's message and not the error:
 * `pg-pool` hangs the client, socket and all, on the error it emits.
 */
export function reportConnectionErrors(
  pool: Pool,
  logger: Pick<Logger, "error">
): void {
  // One line for one lost connection. An idle client's error reaches both
  // listeners, and a checked-out client raises two: what PostgreSQL said
  // (`57P01`, an administrator's shutdown), then the socket closing.
  const lost = new WeakSet<PoolClient>()
  const report = (error: Error, client?: PoolClient) => {
    if (client) {
      if (lost.has(client)) return
      lost.add(client)
    }
    logger.error(
      { sqlstate: pgErrorOf(error)?.code, reason: error.message },
      "PostgreSQL connection lost; the pool opens another on demand"
    )
  }
  pool.on("connect", (client) => {
    client.on("error", (error) => report(error, client))
  })
  pool.on("error", report)
}
