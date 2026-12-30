import type { JobsOptions, WorkerOptions } from "bullmq"

import { QUEUES, type QueueName } from "./queue.constants.js"

/**
 * Queue tuning. Deployment-independent, so it lives here and not in env vars.
 * The datastore is the app's own PostgreSQL (`DATABASE_URL`); moving to Redis
 * later changes `queue.module.ts` and nothing else.
 */
export const queueConfig = {
  /** PostgreSQL schema holding BullMQ's tables. Drizzle owns `public`. */
  schema: "bullmq",
  /**
   * Query connections per Queue/Worker instance. BullMQ opens its LISTEN
   * connection separately, so a small pool is enough.
   */
  poolSize: 2,
  defaultJobOptions: {
    attempts: 5,
    backoff: { type: "exponential", delay: 2_000 },
    removeOnComplete: { age: 24 * 60 * 60, count: 1_000 },
    removeOnFail: { age: 7 * 24 * 60 * 60 },
  } satisfies JobsOptions,
  /**
   * Per-queue job options, which each producer passes with its `jobId`
   * (`MailService`) and `MaintenanceSchedules` gives each Job Scheduler as
   * its jobs' template; they replace `defaultJobOptions`, whose count cap
   * would otherwise apply.
   */
  jobOptions: {
    [QUEUES.MAIL]: {
      attempts: 5,
      backoff: { type: "exponential", delay: 2_000 },
      // Age only: the per-recipient keys are what send each mail once, and a
      // count cap is queue-wide on the PostgreSQL backend and would evict them.
      removeOnComplete: { age: 24 * 60 * 60 },
      removeOnFail: { age: 7 * 24 * 60 * 60 },
    },
    [QUEUES.AI]: {
      // A provider that is down, rate-limited or slow is retried on a longer
      // ladder than mail: its outages last minutes, not seconds.
      attempts: 4,
      backoff: { type: "exponential", delay: 10_000 },
      removeOnComplete: { age: 24 * 60 * 60 },
      removeOnFail: { age: 7 * 24 * 60 * 60 },
    },
    [QUEUES.CHAT]: {
      // A reply is retried only before it has written anything (ADR-014),
      // and someone is watching it start: a short ladder, seconds apart.
      attempts: 3,
      backoff: { type: "exponential", delay: 2_000 },
      removeOnComplete: { age: 24 * 60 * 60 },
      removeOnFail: { age: 7 * 24 * 60 * 60 },
    },
    [QUEUES.BILLING]: {
      // The event is stored before it is queued, so a job that runs out of
      // attempts loses nothing: the provider redelivers, and the row waits.
      attempts: 8,
      backoff: { type: "exponential", delay: 5_000 },
      removeOnComplete: { age: 7 * 24 * 60 * 60 },
      removeOnFail: { age: 30 * 24 * 60 * 60 },
    },
    [QUEUES.MAINTENANCE]: {
      // A tick that fails is not retried: its Job Scheduler adds the next
      // one, which sweeps whatever this one left. Ticks are frequent and
      // carry nothing, so an hour of finished ones and a day of failed ones
      // is all that is kept.
      attempts: 1,
      removeOnComplete: { age: 60 * 60 },
      removeOnFail: { age: 24 * 60 * 60 },
    },
  } satisfies Partial<Record<QueueName, JobsOptions>>,
  /** Per-queue worker options, passed to `@Processor(name, options)`. */
  workers: {
    [QUEUES.MAIL]: {
      concurrency: 5,
      // Resend allows 10 requests/second per team; keep headroom.
      limiter: { max: 8, duration: 1_000 },
    },
    // One provider call per job, each minutes long at worst: a few at once
    // per worker, so one Workspace's burst cannot hold every provider slot.
    [QUEUES.AI]: { concurrency: 4 },
    // One reply per job — several model calls and the tools between them —
    // each open for as long as the model writes.
    [QUEUES.CHAT]: { concurrency: 4 },
    // Applied one at a time, in arrival order, so two events for the same
    // subscription never race each other.
    [QUEUES.BILLING]: { concurrency: 1 },
    // One clean-up at a time per worker: each walks every Workspace that has
    // something to clean, a short tenant scope at a time.
    [QUEUES.MAINTENANCE]: { concurrency: 1 },
  } satisfies Record<QueueName, Partial<WorkerOptions>>,
}
