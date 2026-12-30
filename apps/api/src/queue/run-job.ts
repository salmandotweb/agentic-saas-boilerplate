import type { Logger } from "@nestjs/common"
import { type Job, UnrecoverableError } from "bullmq"
import { z } from "zod"

import { withoutBoundValues } from "../telemetry/error-serializer.js"
import { currentRequestId, inJobContext } from "../telemetry/log-context.js"
import { REQUEST_ID_PATTERN } from "../telemetry/request-id.middleware.js"

export interface JobResult {
  /** Rows the job touched, for its log line. */
  items?: number
}

/**
 * What every job payload may carry beside its own fields: the id of the
 * request that enqueued it, so the job's log lines name the request a user's
 * screenshot names (architecture 09 § Observability). Each `<job>.job.ts`
 * schema extends it; `jobContext()` fills it at enqueue.
 */
export const jobContextSchema = z.object({
  requestId: z.string().regex(REQUEST_ID_PATTERN).optional(),
})

export type JobContext = z.infer<typeof jobContextSchema>

/**
 * The context a producer puts in a payload: the current request's id, read
 * where the payload is built — inside the request, or inside the job that
 * enqueues another, which carries its own request's id on. Empty at boot and
 * in a job no request enqueued.
 */
export function jobContext(): JobContext {
  const requestId = currentRequestId()
  return requestId ? { requestId } : {}
}

/**
 * What a processor throws on a job name it does not know. Retryable on
 * purpose: a job added by a newer producer and picked up by an older worker
 * fails loudly and is retried on its queue's ladder — five attempts over
 * about 30 s on `mail` — rather than being acknowledged and lost.
 * The worker rolls before the API, so the ladder spans the worker's own
 * rolling overlap; a job still unknown when it runs out is failed and kept,
 * to be retried by hand (architecture 06, Consuming a job and Failure).
 */
export class UnknownJobError extends Error {
  constructor(queue: string, name: string) {
    super(`Unknown job "${name}" on the ${queue} queue.`)
    this.name = "UnknownJobError"
  }
}

/**
 * BullMQ's signals that a job was set aside rather than failed — moved to
 * delayed (`DelayedError`), to wait for its children or a rate limit — which
 * the worker handles without spending an attempt. Matched by name, as BullMQ
 * matches them.
 */
const SET_ASIDE = new Set([
  "DelayedError",
  "WaitingError",
  "WaitingChildrenError",
  "RateLimitError",
])

/**
 * Wraps every processor body: one place for timing, for the log lines, and
 * for the discarded-versus-failed distinction.
 *
 * Every line logged inside `fn`, by the processor or by anything it calls,
 * carries the job's `queue`, name (`job`) and `job_id`, and the `request_id`
 * of the request that enqueued it when one did (`inJobContext`, pino's
 * `mixin`). A job `fn` enqueues carries that request id on (`jobContext()`).
 *
 * `UnrecoverableError` means the job can never succeed — a payload that no
 * longer parses, a row that no longer exists — and is rethrown so BullMQ
 * stops retrying: its line says `discarded`. Anything else, `UnknownJobError`
 * included, retries with the queue's backoff and says `failed`, with the
 * attempt and the queue's cap. A job set aside (`DelayedError`) is neither,
 * and is rethrown for BullMQ to handle.
 *
 * The outcome is a log line and nothing more. Work the worker does that the
 * audit log should hold is recorded by the service that performs it, inside
 * the same transaction as the change it describes; a record written here,
 * outside that transaction, could survive a rollback and claim something that
 * never happened.
 */
export async function runJob<T extends JobResult | void>(
  logger: Logger,
  job: Job,
  fn: () => Promise<T>
): Promise<T> {
  const fields = { queue: job.queueName, job: job.name, job_id: job.id }
  const requestId = jobContextSchema.safeParse(job.data).data?.requestId
  return inJobContext({ ...fields, requestId }, async () => {
    const startedAt = Date.now()
    const attempt = job.attemptsMade + 1
    logger.debug({ ...fields, attempt }, "job started")
    try {
      const result = await fn()
      logger.log(
        {
          ...fields,
          latency_ms: Date.now() - startedAt,
          items: (result as JobResult | undefined)?.items,
        },
        "job ok"
      )
      return result
    } catch (error) {
      const latency_ms = Date.now() - startedAt
      if (error instanceof Error && SET_ASIDE.has(error.name)) {
        logger.debug(
          { ...fields, latency_ms, reason: error.name },
          "job set aside"
        )
        throw error
      }
      const discarded = error instanceof UnrecoverableError
      logger.error(
        {
          ...fields,
          latency_ms,
          attempt,
          // Optional for a job a spec builds by hand; BullMQ's have options.
          attempts: job.opts?.attempts,
          status: discarded ? "discarded" : "failed",
          err: error instanceof Error ? error : new Error(String(error)),
        },
        "job failed"
      )
      // What is thrown from here is what BullMQ stores on the failed job, so
      // a failed query leaves without the values it carried. The line above
      // was written first, through the serializer that drops them too.
      throw withoutBoundValues(error)
    }
  })
}
