import { JOBS } from "@acme/shared/constants/queues"
import { z } from "zod"

import { jobContextSchema } from "../../queue/run-job.js"

/**
 * The `maintenance` queue's prune of stored `Idempotency-Key` answers past
 * their expiry (`IdempotencyRepository.pruneExpired`, architecture 03). The
 * name is declared once, in `@acme/shared`'s `JOBS`, and only re-exported
 * here; it is also the id of the Job Scheduler that adds the job
 * (`MaintenanceSchedules`).
 */
export const PRUNE_IDEMPOTENCY_KEYS_JOB = JOBS.PRUNE_IDEMPOTENCY_KEYS

/**
 * Wire format of the job: nothing of its own. A run names no Workspace — it
 * finds the ones with expired answers itself — so the payload is the job
 * context every payload may carry, and a scheduler's is empty.
 */
export const pruneIdempotencyKeysJobSchema = jobContextSchema

export type PruneIdempotencyKeysJobData = z.infer<
  typeof pruneIdempotencyKeysJobSchema
>
