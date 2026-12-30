import { Processor, WorkerHost } from "@nestjs/bullmq"
import { Logger } from "@nestjs/common"
import { DelayedError, type Job, UnrecoverableError } from "bullmq"
import { z } from "zod"

import { queueConfig } from "../../queue/queue.config.js"
import { QUEUES } from "../../queue/queue.constants.js"
import { runJob, UnknownJobError } from "../../queue/run-job.js"
import {
  APPLY_BILLING_EVENT_JOB,
  type ApplyBillingEventJobData,
  applyBillingEventJobSchema,
} from "./apply-billing-event.job.js"
import { BillingEventsService } from "./billing-events.service.js"
import { DodoPaymentsError } from "./dodo-payments.types.js"

/**
 * Consumer side of billing (architecture 11): applies each stored webhook
 * event through `BillingEventsService`, one at a time
 * (`queueConfig.workers.billing`), in the Workspace's own tenant scope.
 * Registered only in `billing-worker.module.ts`, which only `WorkerModule`
 * imports.
 *
 * Failures, by what a later attempt could change: the provider down, slow or
 * rate-limiting retries on the queue's ladder, and its open circuit waits
 * without spending an attempt; the provider refusing the subscription, or
 * answering what billing cannot read, and a payload that does not parse are
 * permanent (`UnrecoverableError`). The event stays stored and unapplied
 * either way, and the provider's next delivery of it queues it again.
 */
@Processor(QUEUES.BILLING, queueConfig.workers[QUEUES.BILLING])
export class BillingProcessor extends WorkerHost {
  private readonly logger = new Logger(BillingProcessor.name)

  constructor(private readonly events: BillingEventsService) {
    super()
  }

  async process(
    job: Job<ApplyBillingEventJobData, { items: number }, string>,
    token?: string
  ): Promise<{ items: number }> {
    return runJob(this.logger, job, () => this.apply(job, token))
  }

  private async apply(
    job: Job<ApplyBillingEventJobData, { items: number }, string>,
    token: string | undefined
  ): Promise<{ items: number }> {
    if (job.name !== APPLY_BILLING_EVENT_JOB) {
      throw new UnknownJobError(QUEUES.BILLING, job.name)
    }

    // Re-validate: this job may have been written by an older deploy.
    const payload = applyBillingEventJobSchema.safeParse(job.data)
    if (!payload.success) {
      throw new UnrecoverableError(
        `Invalid ${APPLY_BILLING_EVENT_JOB} payload:\n${z.prettifyError(payload.error)}`
      )
    }

    try {
      return await this.events.apply(payload.data.eventId)
    } catch (error) {
      if (!(error instanceof DodoPaymentsError)) throw error
      if (!error.retryable) throw new UnrecoverableError(error.message)
      // The provider's circuit is open: nothing was sent, so the job waits
      // for it without spending an attempt, as `MailProcessor` does.
      if (error.retryAfterMs !== undefined && token) {
        await job.moveToDelayed(Date.now() + error.retryAfterMs, token)
        this.logger.warn(
          { retry_after_ms: error.retryAfterMs },
          "billing event deferred while the provider's circuit is open"
        )
        throw new DelayedError()
      }
      throw error
    }
  }
}
