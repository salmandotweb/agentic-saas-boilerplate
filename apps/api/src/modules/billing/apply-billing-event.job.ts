import { JOBS } from "@acme/shared/constants/queues"
import { z } from "zod"

import { jobContextSchema } from "../../queue/run-job.js"

/**
 * The `billing` queue's one job (registry, Queues and jobs): apply a stored
 * webhook event. Its name is declared once, in `@acme/shared`'s `JOBS`, and
 * only re-exported here.
 */
export const APPLY_BILLING_EVENT_JOB = JOBS.APPLY_BILLING_EVENT

/**
 * The payload: the event's id — its `webhook-id`, the key of
 * `billing_events` — and nothing the worker could act on without reading
 * the stored row. Parsed before `queue.add`, and again in the processor.
 */
export const applyBillingEventJobSchema = jobContextSchema.extend({
  eventId: z.string().min(1).max(255),
})

export type ApplyBillingEventJobData = z.infer<
  typeof applyBillingEventJobSchema
>

/**
 * The job's id: one per event, so the same event queued again while its job
 * is kept — a redelivery before the first ran — is the same job.
 */
export function applyBillingEventJobId(eventId: string): string {
  return `billing-event/${eventId}`
}
