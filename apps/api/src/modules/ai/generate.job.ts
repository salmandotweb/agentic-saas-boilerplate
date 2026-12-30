import { JOBS } from "@acme/shared/constants/queues"
import { z } from "zod"

import { jobContextSchema } from "../../queue/run-job.js"

/**
 * The `ai` queue's one job: run a queued generation's provider call in the
 * worker (ADR-010). The name is declared once, in `@acme/shared`'s `JOBS`,
 * and only re-exported here, as every job name is.
 */
export const GENERATE_JOB = JOBS.GENERATE

/**
 * Wire format of a job on the `ai` queue: ids only — never the prompt, which
 * the processor reads from its row inside the Workspace's scope — and the
 * enqueuing request's `requestId` (`jobContextSchema`) for its log lines.
 * Parsed before `queue.add` and again in the processor, since a job that sat
 * in the queue across a deploy may have been written by older code.
 */
export const generateJobSchema = jobContextSchema.extend({
  workspaceId: z.uuid(),
  generationId: z.uuid(),
})

export type GenerateJobData = z.infer<typeof generateJobSchema>

/**
 * The job's id: one job per generation, so an enqueue repeated while the job
 * is retained collapses into the first (architecture 06, Producing a job).
 */
export function generateJobId(generationId: string): string {
  return `generate/${generationId}`
}
