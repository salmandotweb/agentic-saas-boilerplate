import { JOBS } from "@acme/shared/constants/queues"
import { z } from "zod"

import { jobContextSchema } from "../../queue/run-job.js"

/**
 * The `maintenance` queue's sweep of chat replies nobody is writing
 * (`StuckRepliesService`, ADR-014). The name is declared once, in
 * `@acme/shared`'s `JOBS`, and only re-exported here; it is also the id of
 * the Job Scheduler that adds the job (`MaintenanceSchedules`).
 */
export const SWEEP_STUCK_REPLIES_JOB = JOBS.SWEEP_STUCK_REPLIES

/**
 * Wire format of the job: nothing of its own. A run names no Workspace — it
 * finds the ones with something to settle itself — so the payload is the
 * job context every payload may carry, and a scheduler's is empty.
 */
export const sweepStuckRepliesJobSchema = jobContextSchema

export type SweepStuckRepliesJobData = z.infer<
  typeof sweepStuckRepliesJobSchema
>
