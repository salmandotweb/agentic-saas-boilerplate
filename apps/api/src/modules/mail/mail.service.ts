import { InjectQueue } from "@nestjs/bullmq"
import { Injectable } from "@nestjs/common"
import type { JobsOptions, Queue } from "bullmq"

import {
  afterTenantCommit,
  TenantStorage,
} from "../../common/tenant/tenant.storage.js"
import { queueConfig } from "../../queue/queue.config.js"
import { QUEUES } from "../../queue/queue.constants.js"
import { jobContext } from "../../queue/run-job.js"
import {
  type AccountMailRequest,
  SEND_MAIL_JOB,
  type SendMailJobData,
  type SendMailRequest,
  sendMailJobSchema,
} from "./send-mail.job.js"

export type MailQueue = Queue<SendMailJobData, void, typeof SEND_MAIL_JOB>

/**
 * Producer side of email: anything slow is queued (architecture 06).
 *
 * Nothing is sent inline, and nothing is queued before the transaction that
 * caused it commits (architecture 06 § Producing a job): `send()` validates
 * the mail at once and enqueues it through `afterTenantCommit`, so a
 * rolled-back invite or sign-up leaves no job, and a slow or failing queue
 * never fails the request that asked.
 */
@Injectable()
export class MailService {
  constructor(@InjectQueue(QUEUES.MAIL) private readonly queue: MailQueue) {}

  /**
   * Queues an email once the current tenant scope commits. Throws
   * `WorkspaceContextMissing` outside a scope: a mail with no transaction to
   * follow is `sendAccountMail`'s, and only the auth module's.
   */
  send(request: SendMailRequest): void {
    const data = toJobData(request)
    const options = jobOptions(request)
    afterTenantCommit(async () => {
      await this.queue.add(SEND_MAIL_JOB, data, options)
    })
  }

  /**
   * The one exemption from `send()`'s rule (architecture 06 § Invariants;
   * `eslint.config.js`): the auth module's `verify-email`, `password-reset`
   * and `welcome`, which have no tenant scope to follow. The caller enqueues
   * only after the root-pool write the mail follows has resolved — the one
   * that stored its token, or the verification it welcomes — never inside a
   * transaction. Resolves once the job is stored.
   *
   * `auth.service.ts` is the only file the lint rule lets call it, and it
   * refuses inside a tenant scope, where a mail has a commit to wait for and
   * `send()` waits for it: queued from here, sign-up's `verify-email` would
   * outlive a rolled-back sign-up.
   */
  async sendAccountMail(request: AccountMailRequest): Promise<void> {
    if (TenantStorage.current()) throw new AccountMailInScopeError()
    const data = toJobData(request)
    await this.queue.add(SEND_MAIL_JOB, data, jobOptions(request))
  }
}

/** `sendAccountMail` called inside a tenant scope, which `send()` serves. */
export class AccountMailInScopeError extends Error {
  constructor() {
    super(
      "sendAccountMail queues at once; inside a tenant scope use send(), which waits for the commit"
    )
    this.name = "AccountMailInScopeError"
  }
}

/**
 * The job, with the id of the request that asked for it (`jobContext()`),
 * read now, where `send` or `sendAccountMail` was called, so the mail's log
 * lines in the worker name that request.
 */
function toJobData(request: SendMailRequest): SendMailJobData {
  return sendMailJobSchema.parse({
    to: [request.to].flat(),
    template: request.template,
    props: request.props,
    replyTo: request.replyTo,
    ...jobContext(),
  })
}

/** The `mail` queue's options, and the mail's key as its `jobId`. */
function jobOptions(request: SendMailRequest): JobsOptions {
  return {
    ...queueConfig.jobOptions[QUEUES.MAIL],
    ...(request.key ? { jobId: request.key } : {}),
  }
}
