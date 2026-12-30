import { JOBS } from "@acme/shared/constants/queues"
import { z } from "zod"

import { jobContextSchema } from "../../queue/run-job.js"

/**
 * The `maintenance` queue's prune of what the auth module's expiring rows
 * leave behind: sessions, auth tokens and OAuth states past their expiry,
 * and sign-in failures older than the lockout window
 * (`AuthRepository.pruneExpired`, architecture 03). The name is declared
 * once, in `@acme/shared`'s `JOBS`, and only re-exported here; it is also
 * the id of the Job Scheduler that adds the job (`MaintenanceSchedules`).
 */
export const PRUNE_AUTH_RECORDS_JOB = JOBS.PRUNE_AUTH_RECORDS

/**
 * Wire format of the job: nothing of its own. The rows belong to no
 * Workspace, so a run names none; the payload is the job context every
 * payload may carry, and a scheduler's is empty.
 */
export const pruneAuthRecordsJobSchema = jobContextSchema

export type PruneAuthRecordsJobData = z.infer<typeof pruneAuthRecordsJobSchema>
