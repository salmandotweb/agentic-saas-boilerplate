import { JOBS } from "@acme/shared/constants/queues"
import { z } from "zod"

import { jobContextSchema } from "../../queue/run-job.js"

import { mailConfig } from "./mail.config.js"
import {
  TEMPLATE_NAMES,
  type TemplateName,
  type TemplateProps,
} from "./core/templates.js"

/**
 * A job name is a wire value — BullMQ stores it on the job row and the
 * processor switches on it — so it is declared once, in
 * `@acme/shared`'s `JOBS`, and only re-exported here. Spelling it a
 * second time is how a queue drifts into `send-email` on one side and
 * `send-mail` on the other.
 */
export const SEND_MAIL_JOB = JOBS.SEND_MAIL

/**
 * Wire format of a job on the `mail` queue. Parsed before `queue.add` and
 * parsed again in the processor: a job that sat in the queue across a deploy
 * may have been written by older code. It carries the enqueuing request's
 * `requestId` (`jobContextSchema`) for its log lines.
 */
export const sendMailJobSchema = jobContextSchema.extend({
  to: z.array(z.email()).min(1).max(mailConfig.maxRecipients),
  template: z.enum(TEMPLATE_NAMES),
  props: z.record(z.string(), z.unknown()),
  replyTo: z.email().optional(),
})

export type SendMailJobData = z.infer<typeof sendMailJobSchema>

/**
 * What producers pass to `MailService.send()`. A discriminated union over the
 * template registry, so `props` is checked against the chosen template at the
 * call site rather than in the worker.
 */
export type SendMailRequest = {
  [Name in TemplateName]: {
    to: string | string[]
    template: Name
    props: TemplateProps<Name>
    replyTo?: string
    /**
     * Stable key naming one mail, such as `verify-email/<tokenId>`. Adding
     * the same key again while the job is retained is a no-op, so the same
     * mail enqueued twice is sent once. A key names one link, not one row:
     * an invitation is re-sent on its own row, so its key is
     * `workspace-invitation/<id>/<issued ms>`, or a resend inside the
     * queue's retention would be swallowed. A retried request that issues a
     * new link is a new mail; deduplicating that is `Idempotency-Key`'s job:
     * an invite retried with its key is answered from `idempotency_keys` and
     * never reaches here (architecture 04 § Idempotency).
     */
    key?: string
  }
}[TemplateName]

/**
 * The mails `MailService.sendAccountMail` may queue outside a tenant scope:
 * the auth module's, each after the root-pool write it follows — the one
 * that stored its token, or, for `welcome`, the first verification of the
 * address (architecture 06 § Invariants). Any other template goes through
 * `send()`, after its transaction commits.
 */
export type AccountMailRequest = Extract<
  SendMailRequest,
  { template: "verify-email" | "password-reset" | "welcome" }
>
