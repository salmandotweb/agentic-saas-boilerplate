import { Processor, WorkerHost } from "@nestjs/bullmq"
import { Logger } from "@nestjs/common"
import { DelayedError, type Job, UnrecoverableError } from "bullmq"
import { z } from "zod"

import { queueConfig } from "../../queue/queue.config.js"
import { QUEUES } from "../../queue/queue.constants.js"
import { runJob, UnknownJobError } from "../../queue/run-job.js"
import {
  InjectMailTransport,
  MailDeliveryError,
  type MailTransport,
} from "./mail.transport.js"
import {
  SEND_MAIL_JOB,
  type SendMailJobData,
  sendMailJobSchema,
} from "./send-mail.job.js"

/**
 * Consumer side of email. Registered only in `mail-worker.module.ts`, which
 * only `WorkerModule` imports — the HTTP process produces jobs and never
 * processes them.
 *
 * At the `mail` queue's concurrency and under its limiter
 * (`queueConfig.workers`). Each job runs inside `runJob`, so the
 * transport's line names the job and the request that asked for the mail.
 */
@Processor(QUEUES.MAIL, queueConfig.workers[QUEUES.MAIL])
export class MailProcessor extends WorkerHost {
  private readonly logger = new Logger(MailProcessor.name)

  constructor(
    @InjectMailTransport() private readonly transport: MailTransport
  ) {
    super()
  }

  async process(
    job: Job<SendMailJobData, void, string>,
    token?: string
  ): Promise<void> {
    return runJob(this.logger, job, () => this.send(job, token))
  }

  private async send(
    job: Job<SendMailJobData, void, string>,
    token: string | undefined
  ): Promise<void> {
    if (job.name !== SEND_MAIL_JOB) {
      throw new UnknownJobError(QUEUES.MAIL, job.name)
    }

    // Re-validate: this job may have been written by an older deploy.
    const payload = sendMailJobSchema.safeParse(job.data)
    if (!payload.success) {
      throw new UnrecoverableError(
        `Invalid ${SEND_MAIL_JOB} payload:\n${z.prettifyError(payload.error)}`
      )
    }

    try {
      await this.transport.deliver({
        to: payload.data.to,
        template: payload.data.template,
        props: payload.data.props,
        replyTo: payload.data.replyTo,
        idempotencyKey: job.id,
      })
    } catch (error) {
      if (!(error instanceof MailDeliveryError)) throw error
      // A mail that fails the same way every time stops here.
      if (!error.retryable) throw new UnrecoverableError(error.message)
      // Nothing was sent: Resend's circuit is open. The job waits for the
      // circuit without spending an attempt, or a burst of failures would
      // use up the whole backoff ladder inside one open window and drop
      // mail Resend could have taken a minute later.
      if (error.retryAfterMs !== undefined && token) {
        await job.moveToDelayed(Date.now() + error.retryAfterMs, token)
        this.logger.warn(
          {
            template: payload.data.template,
            retry_after_ms: error.retryAfterMs,
          },
          "mail deferred while Resend's circuit is open"
        )
        throw new DelayedError()
      }
      // Anything else is retried on the queue's backoff.
      throw error
    }
  }
}
