import { parseArgs } from "node:util"

import {
  createPostgresBackend,
  ErrorCode,
  type Job,
  Queue,
  setDefaultBackendFactory,
  type ConnectionOptions,
  type PostgresPoolConfig,
} from "bullmq"
import { pino } from "pino"

import { validateEnv } from "../config/env.js"
import { pgErrorOf } from "../database/pg-errors.js"
import { lineOptions } from "../telemetry/line-options.js"

import { queueConfig } from "./queue.config.js"
import { QUEUE_NAMES } from "./queue.constants.js"

// An operator's explicit tool, not a service log (architecture 09 § Failed
// jobs). With no flag it exports the failed jobs and changes nothing. With
// `--retry <id>` or `--retry-all --queue <name>` it moves failed jobs back to
// waiting, where the running worker takes them: this process never starts a
// consumer of its own, so a retried job runs in the worker, in its own tenant
// scope, exactly as its first attempt did.
const logger = pino(lineOptions("worker", "info"), process.stderr)
for (const file of [".env.local", ".env"]) {
  try {
    process.loadEnvFile(file)
  } catch {
    /* Environment-only deployments. */
  }
}
const env = validateEnv(process.env)
const { values } = parseArgs({
  options: {
    queue: { type: "string" },
    offset: { type: "string" },
    limit: { type: "string" },
    retry: { type: "string" },
    "retry-all": { type: "boolean", default: false },
  },
})
const retryAll = values["retry-all"]
const retrying = values.retry !== undefined || retryAll
const offset = Number(values.offset ?? "0")
const limit = Number(values.limit ?? "50")
if (
  !Number.isSafeInteger(offset) ||
  offset < 0 ||
  !Number.isSafeInteger(limit) ||
  limit < 1 ||
  limit > 500
) {
  throw new Error(
    "--offset must be a nonnegative integer; --limit must be between 1 and 500"
  )
}
if (values.queue && !QUEUE_NAMES.some((name) => name === values.queue)) {
  throw new Error(`--queue must be one of: ${QUEUE_NAMES.join(", ")}`)
}
if (values.retry !== undefined && retryAll) {
  throw new Error("Pass --retry <id> or --retry-all, not both")
}
if (values.retry === "") {
  throw new Error("--retry needs a job id, as the export prints it")
}
if (retryAll && !values.queue) {
  throw new Error(
    `--retry-all needs --queue, one of: ${QUEUE_NAMES.join(", ")}: it never retries every queue at once`
  )
}
if (retrying && (values.offset !== undefined || values.limit !== undefined)) {
  throw new Error("--offset and --limit page the export; a retry takes neither")
}

/** A page of the collection pass of `--retry-all`. */
const RETRY_PAGE = 500

/**
 * A retry starts the job's attempts again, so it climbs its queue's whole
 * retry ladder as a new job would instead of failing for good on its next
 * error.
 */
const FRESH_ATTEMPTS = { resetAttemptsMade: true, resetAttemptsStarted: true }

setDefaultBackendFactory(createPostgresBackend)

function open(name: string): Queue {
  return new Queue(name, {
    connection: {
      connectionString: env.DATABASE_URL,
      schema: queueConfig.schema,
      migrate: false,
    } satisfies PostgresPoolConfig as ConnectionOptions,
  })
}

function print(result: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(result)}\n`)
}

/**
 * Moves one failed job back to waiting. `false` when it is no longer failed
 * or no longer there — a worker, or another operator, got to it first.
 */
async function retried(job: Job): Promise<boolean> {
  try {
    await job.retry("failed", FRESH_ATTEMPTS)
    return true
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code
    if (code === ErrorCode.JobNotInState || code === ErrorCode.JobNotExist) {
      return false
    }
    throw error
  }
}

async function exportFailed(names: readonly string[]): Promise<void> {
  for (const name of names) {
    const queue = open(name)
    try {
      const jobs = await queue.getFailed(offset, offset + limit - 1)
      const total = await queue.getFailedCount()
      print({
        queue: name,
        total,
        offset,
        next_offset: offset + jobs.length < total ? offset + jobs.length : null,
        jobs: jobs.map((job) => ({
          id: job.id,
          name: job.name,
          payload: job.data,
          error: job.failedReason,
          attempts_made: job.attemptsMade,
          attempts: job.opts.attempts ?? 1,
          failed_at: job.finishedOn
            ? new Date(job.finishedOn).toISOString()
            : null,
        })),
      })
    } finally {
      await queue.close()
    }
  }
}

/**
 * Retries the failed job with this id. An id is unique within a queue, not
 * across them, so without `--queue` it must be failed in exactly one.
 */
async function retryOne(names: readonly string[], id: string): Promise<void> {
  const found: { queue: Queue; job: Job }[] = []
  try {
    for (const name of names) {
      const queue = open(name)
      const job = (await queue.getJob(id)) as Job | undefined
      if (job && (await job.isFailed())) found.push({ queue, job })
      else await queue.close()
    }
    if (found.length === 0) {
      logger.error(
        { job_id: id, searched: names },
        "No failed job has this id; the export lists the ids that can be retried"
      )
      process.exitCode = 1
      return
    }
    if (found.length > 1) {
      logger.error(
        { job_id: id, found_in: found.map(({ queue }) => queue.name) },
        "More than one queue has a failed job with this id; pass --queue"
      )
      process.exitCode = 1
      return
    }
    const { queue, job } = found[0]!
    const moved = await retried(job)
    print({ queue: queue.name, retried: moved ? 1 : 0, skipped: moved ? 0 : 1 })
  } finally {
    await Promise.all(found.map(({ queue }) => queue.close()))
  }
}

/**
 * Retries every job that is failed in one queue now. The ids are collected
 * first, oldest first, and each is retried once: a job that fails again while
 * this runs is left failed rather than retried in a loop.
 */
async function retryEvery(name: string): Promise<void> {
  const queue = open(name)
  try {
    const failed = new Map<string, Job>()
    for (let start = 0; ; start += RETRY_PAGE) {
      const page = (await queue.getJobs(
        "failed",
        start,
        start + RETRY_PAGE - 1,
        true
      )) as Job[]
      for (const job of page) if (job.id) failed.set(job.id, job)
      if (page.length < RETRY_PAGE) break
    }
    let moved = 0
    for (const job of failed.values()) if (await retried(job)) moved += 1
    print({
      queue: name,
      retried: moved,
      skipped: failed.size - moved,
      // What the export would list now: a job that failed again already, or
      // one that failed while this ran.
      still_failed: await queue.getFailedCount(),
    })
  } finally {
    await queue.close()
  }
}

const names = QUEUE_NAMES.filter(
  (name) => !values.queue || name === values.queue
)
try {
  if (values.retry !== undefined) await retryOne(names, values.retry)
  else if (retryAll) await retryEvery(values.queue!)
  else await exportFailed(names)
} catch (error) {
  // The code and never the message or the job: a payload stays on stdout,
  // for the operator who asked for it, and out of the log stream.
  const sqlstate = pgErrorOf(error)?.code
  logger.error(
    sqlstate
      ? { sqlstate }
      : { error_code: (error as NodeJS.ErrnoException | null)?.code },
    retrying
      ? "Failed-job retry could not reach the queue backend; some jobs may already be waiting again"
      : "Failed-job inspection could not read the queue backend"
  )
  process.exitCode = 1
}
