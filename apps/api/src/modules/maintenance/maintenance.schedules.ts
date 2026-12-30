import { InjectQueue } from "@nestjs/bullmq"
import { Injectable, type OnApplicationBootstrap } from "@nestjs/common"
import type { Queue } from "bullmq"

import { apiConfig } from "../../common/api.config.js"
import { queueConfig } from "../../queue/queue.config.js"
import { QUEUES } from "../../queue/queue.constants.js"
import { authConfig } from "../auth/auth.config.js"
import { chatConfig } from "../chat/chat.config.js"
import { PRUNE_AUTH_RECORDS_JOB } from "./prune-auth-records.job.js"
import { PRUNE_IDEMPOTENCY_KEYS_JOB } from "./prune-idempotency-keys.job.js"
import { SWEEP_STUCK_REPLIES_JOB } from "./sweep-stuck-replies.job.js"

export type MaintenanceQueue = Queue<Record<string, never>, unknown, string>

/**
 * Every scheduled job and how often it runs: the cadence is its feature's
 * config, never env (ADR-007). A job's name is its scheduler's id.
 */
export const MAINTENANCE_SCHEDULES = [
  { job: SWEEP_STUCK_REPLIES_JOB, everyMs: chatConfig.sweep.everyMs },
  {
    job: PRUNE_IDEMPOTENCY_KEYS_JOB,
    everyMs: apiConfig.idempotencyPrune.everyMs,
  },
  { job: PRUNE_AUTH_RECORDS_JOB, everyMs: authConfig.prune.everyMs },
] as const

/**
 * Registers the scheduled clean-ups when the worker boots (architecture 06 §
 * Scheduled work): one BullMQ Job Scheduler per job, upserted under the
 * job's name, so every worker that starts — and every deploy — leaves
 * exactly one of each, at the cadence the running code's config names. The
 * first run is due at once; BullMQ adds the next as each one starts.
 *
 * It is the one place a job is added with no commit to follow: a scheduler
 * is not work for a row, and its payload is empty. Provided only by
 * `maintenance-worker.module.ts`, so the HTTP process schedules nothing; a
 * worker that cannot register its schedules fails its boot, as one that
 * cannot reach the database does.
 */
@Injectable()
export class MaintenanceSchedules implements OnApplicationBootstrap {
  constructor(
    @InjectQueue(QUEUES.MAINTENANCE) private readonly queue: MaintenanceQueue
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    for (const { job, everyMs } of MAINTENANCE_SCHEDULES) {
      await this.queue.upsertJobScheduler(
        job,
        { every: everyMs },
        {
          name: job,
          data: {},
          opts: queueConfig.jobOptions[QUEUES.MAINTENANCE],
        }
      )
    }
  }
}
