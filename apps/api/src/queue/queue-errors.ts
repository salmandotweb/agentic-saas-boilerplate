import { getQueueToken, WorkerHost } from "@nestjs/bullmq"
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleInit,
} from "@nestjs/common"
import { DiscoveryService, ModuleRef } from "@nestjs/core"
import type { Queue } from "bullmq"

import { pgErrorOf } from "../database/pg-errors.js"

import { QUEUE_NAMES } from "./queue.constants.js"

/** What a `Queue` and a `Worker` have in common here. */
interface ErrorSource {
  on(event: "error", listener: (error: Error) => void): unknown
}

/**
 * Writes what a Queue or a Worker raises on `'error'` as a log line.
 *
 * BullMQ raises there whatever goes wrong outside a call of ours: one of its
 * own PostgreSQL connections dropping, a poll or a lock renewal failing while
 * the database restarts. It never lets that end the process, but with no
 * listener it prints the error with `console.error`, past pino and its
 * redaction. `side` says which process role the instance plays: a `producer`
 * is a Queue (both services have them), a `consumer` a Worker.
 *
 * The line carries the error's name, its SQLSTATE and the driver's message
 * and not the error: BullMQ forwards what `pg-pool` emitted, and `pg-pool`
 * hangs the client on it, so the whole error would write the connection's
 * host, user and database, and its cancel key, into the log
 * (`database/pool-errors.ts` leaves it out for the same reason).
 */
export function reportQueueErrors(
  source: ErrorSource,
  fields: { queue: string; side: "producer" | "consumer" },
  logger: Pick<Logger, "error">
): void {
  source.on("error", (error) => {
    logger.error(
      {
        ...fields,
        type: error.name,
        sqlstate: pgErrorOf(error)?.code,
        reason: error.message,
      },
      "queue backend error"
    )
  })
}

/**
 * Attaches `reportQueueErrors` to every Queue this process registers and to
 * the Worker behind every `@Processor` it provides. `@nestjs/bullmq` builds
 * the Workers in its own `onModuleInit`, so they are reached once the
 * application has bootstrapped; the API has none.
 */
@Injectable()
export class QueueErrorReporter
  implements OnModuleInit, OnApplicationBootstrap
{
  private readonly logger = new Logger("Queue")

  constructor(
    private readonly moduleRef: ModuleRef,
    private readonly discovery: DiscoveryService
  ) {}

  onModuleInit(): void {
    for (const queue of QUEUE_NAMES) {
      reportQueueErrors(
        this.moduleRef.get<Queue>(getQueueToken(queue), { strict: false }),
        { queue, side: "producer" },
        this.logger
      )
    }
  }

  onApplicationBootstrap(): void {
    for (const { instance } of this.discovery.getProviders()) {
      if (!(instance instanceof WorkerHost)) continue
      const { worker } = instance
      reportQueueErrors(
        worker,
        { queue: worker.name, side: "consumer" },
        this.logger
      )
    }
  }
}
