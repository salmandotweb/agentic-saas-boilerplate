import { InjectQueue } from "@nestjs/bullmq"
import { Injectable } from "@nestjs/common"
import type { Queue } from "bullmq"

import { Problems } from "../../common/problems/problem.exception.js"
import { queueConfig } from "../../queue/queue.config.js"
import { QUEUES } from "../../queue/queue.constants.js"
import { jobContext } from "../../queue/run-job.js"
import {
  APPLY_BILLING_EVENT_JOB,
  type ApplyBillingEventJobData,
  applyBillingEventJobId,
  applyBillingEventJobSchema,
} from "./apply-billing-event.job.js"
import { BillingEventsRepository } from "./billing-events.repository.js"
import { storedEventPayload } from "./core/billing-state.js"
import { DodoPaymentsClient } from "./dodo-payments.client.js"
import {
  DodoWebhookError,
  type VerifiedWebhook,
  type WebhookHeaders,
} from "./dodo-payments.webhook.js"

export type BillingQueue = Queue<
  ApplyBillingEventJobData,
  { items: number },
  typeof APPLY_BILLING_EVENT_JOB
>

/** What the webhook answers the provider: the event it now holds. */
export interface WebhookReceipt {
  /** The event's `webhook-id`. */
  id: string
  /** It had been delivered before; nothing new was stored. */
  duplicate: boolean
}

/**
 * `POST /webhooks/dodo` (architecture 11, § The webhook): verify the
 * delivery, keep the event once, queue it, answer — fast, since the provider
 * waits on the answer and retries a slow one. Applying it is the worker's
 * (`BillingEventsService`), in the Workspace's own scope.
 */
@Injectable()
export class BillingWebhookService {
  constructor(
    private readonly dodo: DodoPaymentsClient,
    private readonly events: BillingEventsRepository,
    @InjectQueue(QUEUES.BILLING) private readonly queue: BillingQueue
  ) {}

  /**
   * An authentic event is stored under its `webhook-id` — its type and the
   * ids it names (`storedEventPayload`), never the customer's details — and
   * queued; a redelivery of one already stored stores nothing, and while the
   * event waits unapplied its job is queued again, or put back when it
   * finished without applying it (`enqueueStoredEvent`) — so a redelivery
   * repairs an enqueue a failure lost or a job the worker gave up on, and
   * never applies an event twice. A delivery that fails its signature is
   * `401`, an authentic one that is no event `422`, and a deployment with no
   * billing `409 provider_unavailable`.
   */
  async receive(
    rawBody: Buffer,
    headers: WebhookHeaders
  ): Promise<WebhookReceipt> {
    const event = this.verify(rawBody, headers)
    const stored = await this.events.insert({
      id: event.id,
      type: event.type,
      payload: storedEventPayload(event.payload),
    })
    if (stored || (await this.events.findPending(event.id)) !== null) {
      await this.enqueueStoredEvent(event.id)
    }
    return { id: event.id, duplicate: !stored }
  }

  private verify(rawBody: Buffer, headers: WebhookHeaders): VerifiedWebhook {
    try {
      return this.dodo.verifyWebhook(rawBody, headers)
    } catch (error) {
      if (!(error instanceof DodoWebhookError)) throw error
      if (error.kind === "signature") {
        throw Problems.unauthenticated(
          "The webhook signature could not be verified."
        )
      }
      throw Problems.validation(
        [{ path: "body", code: "invalid_event", message: error.message }],
        "The webhook's event could not be read."
      )
    }
  }

  /**
   * The one enqueue the billing module makes, and the second exemption from
   * the enqueue-after-commit rule (`eslint.config.js`; architecture 06 §
   * Invariants), beside the auth module's account mails: there is no tenant
   * scope to wait for, because no Workspace is known yet, and the root-pool
   * insert that stored the event it names has resolved, so the worker always
   * finds its row. A failure here fails the delivery, and the provider's
   * retry queues it again.
   *
   * The event's job keeps its id (`applyBillingEventJobId`), and the queue
   * keeps a finished job for weeks (`queueConfig.jobOptions.billing`), during
   * which adding it again does nothing (the PostgreSQL backend's `add_job`
   * is `ON CONFLICT DO NOTHING`). So a job that finished with its event
   * still unapplied — discarded, say, for a subscription the provider did
   * not know yet — goes back to waiting with its attempts renewed, and only
   * an event with no job is added: the redelivery that would otherwise answer
   * `duplicate` and never apply is the one that repairs it.
   */
  private async enqueueStoredEvent(eventId: string): Promise<void> {
    const jobId = applyBillingEventJobId(eventId)
    const job = await this.queue.getJob(jobId)
    const state = job ? await job.getState() : "unknown"
    if (job && (state === "failed" || state === "completed")) {
      try {
        await job.retry(state, {
          resetAttemptsMade: true,
          resetAttemptsStarted: true,
        })
      } catch (error) {
        // Another delivery of the same event put it back first.
        if ((await job.getState()) === state) throw error
      }
      return
    }
    if (job && state !== "unknown") return
    const data = applyBillingEventJobSchema.parse({ eventId, ...jobContext() })
    await this.queue.add(APPLY_BILLING_EVENT_JOB, data, {
      ...queueConfig.jobOptions[QUEUES.BILLING],
      jobId,
    })
  }
}
