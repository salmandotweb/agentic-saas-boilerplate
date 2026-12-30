import { JOBS } from "@acme/shared/constants/queues"
import { z } from "zod"

import { jobContextSchema } from "../../queue/run-job.js"

/**
 * The `chat` queue's one job: write a queued reply in the worker — the model
 * calls and the tool calls between them (ADR-010, ADR-014). The name is
 * declared once, in `@acme/shared`'s `JOBS`, and only re-exported here.
 */
export const REPLY_JOB = JOBS.REPLY

/**
 * Wire format of a job on the `chat` queue: ids only — never a message's
 * text, which the processor reads from its rows inside the Workspace's scope
 * — and the enqueuing request's `requestId` for its log lines. Parsed before
 * `queue.add` and again in the processor.
 */
export const replyJobSchema = jobContextSchema.extend({
  workspaceId: z.uuid(),
  messageId: z.uuid(),
})

export type ReplyJobData = z.infer<typeof replyJobSchema>

/** The job's id: one job per reply, so a repeated enqueue collapses into the first. */
export function replyJobId(messageId: string): string {
  return `reply/${messageId}`
}
