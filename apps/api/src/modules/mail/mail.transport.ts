import { Inject, Logger } from "@nestjs/common"
import {
  EmailPropsError,
  render,
  type RenderedEmail,
  type TemplateProps,
} from "@acme/email"

import {
  type OutboundHttp,
  OutboundHttpError,
} from "../../common/http/outbound-http.js"
import { maskEmail } from "../workspaces/core/invitation.js"

import type { TemplateName } from "./core/templates.js"
import { mailConfig } from "./mail.config.js"

export const MAIL_TRANSPORT = Symbol("MAIL_TRANSPORT")

/** `@InjectMailTransport() private readonly transport: MailTransport`. */
export const InjectMailTransport = () => Inject(MAIL_TRANSPORT)

export interface OutboundEmail {
  to: string[]
  template: TemplateName
  props: Record<string, unknown>
  replyTo?: string | undefined
  /** Forwarded as the provider idempotency key so a retry cannot double-send. */
  idempotencyKey?: string | undefined
}

export interface MailTransport {
  deliver(email: OutboundEmail): Promise<void>
}

/**
 * A mail that did not go. `retryable` is what `MailProcessor` reads: a
 * later attempt may get past a timeout, a `429` or a `5xx`, while a mail
 * that cannot be rendered, a key Resend refuses or an address it rejects
 * fails the same way every time, so the job stops at once. The message names
 * the template and the reason, never an address or the text.
 */
export class MailDeliveryError extends Error {
  /**
   * Set when nothing was sent because Resend's circuit is open
   * (`OutboundHttpError.retryAfterMs`): how long until it lets a call
   * through. `MailProcessor` delays the job that long without spending one
   * of its attempts.
   */
  readonly retryAfterMs: number | undefined

  constructor(
    message: string,
    readonly retryable: boolean,
    options: ErrorOptions & { retryAfterMs?: number | undefined } = {}
  ) {
    super(message, options)
    this.name = "MailDeliveryError"
    this.retryAfterMs = options.retryAfterMs
  }
}

export interface ResendSettings {
  /** `RESEND_API_KEY`: sent as the bearer token, and nowhere else. */
  apiKey: string
  /** `APP_URL`, the origin every link in a mail starts with. */
  appUrl: string
  /** `mailConfig.resendEmailsUrl` unless a spec points it elsewhere. */
  endpoint?: string
}

/**
 * Delivery through Resend's HTTP API when `RESEND_API_KEY` is set: one
 * `POST /emails` per mail, carrying both parts `@acme/email` renders — the
 * HTML and the plain text a client without HTML shows — through
 * `OutboundHttp`, so the mail reaches Resend only at a public address,
 * within the timeouts and the size cap, and never by a redirect
 * (architecture 07 § Outbound requests), and with the job's id as Resend's
 * `Idempotency-Key`, so a retried job that did reach Resend is not sent
 * twice.
 */
export class ResendTransport implements MailTransport {
  private readonly logger = new Logger(ResendTransport.name)

  constructor(
    private readonly http: OutboundHttp,
    private readonly settings: ResendSettings
  ) {}

  async deliver(email: OutboundEmail): Promise<void> {
    const mail = await rendered(email, this.settings.appUrl)
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.settings.apiKey}`,
      "content-type": "application/json",
    }
    if (email.idempotencyKey) headers["idempotency-key"] = email.idempotencyKey

    let body: string
    try {
      const answer = await this.http.request(
        this.settings.endpoint ?? mailConfig.resendEmailsUrl,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            from: mailConfig.fromAddress,
            to: email.to,
            subject: mail.subject,
            html: mail.html,
            text: mail.text,
            reply_to: email.replyTo ?? mailConfig.replyToAddress,
          }),
        }
      )
      body = answer.body
    } catch (error) {
      throw notDelivered(email.template, error)
    }
    this.logger.log(
      {
        template: email.template,
        recipients: email.to.length,
        resend_id: resendField(body, "id"),
      },
      "mail sent"
    )
  }
}

export interface LogSettings {
  /** `APP_URL`, the origin every link in a mail starts with. */
  appUrl: string
  /**
   * Whether each line carries the mail's link: in development only, where
   * following the link in the log is how a sign-up is verified, a password
   * reset and an invitation accepted. Never elsewhere: the link holds the
   * token.
   */
  showLinks: boolean
}

/**
 * What runs when `RESEND_API_KEY` is unset — development, tests and CI —
 * and production refuses to boot without the key. The mail is rendered, so
 * a mail that could not be sent fails here too, and then dropped: one line
 * per mail with its template and the masked recipients, never the HTML or
 * the text, and in development its link.
 */
export class LogTransport implements MailTransport {
  private readonly logger = new Logger(LogTransport.name)

  constructor(private readonly settings: LogSettings) {
    this.logger.warn(
      settings.showLinks
        ? "RESEND_API_KEY is unset: mail is logged with its link, not sent"
        : "RESEND_API_KEY is unset: mail is logged, not sent"
    )
  }

  async deliver(email: OutboundEmail): Promise<void> {
    const mail = await rendered(email, this.settings.appUrl)
    this.logger.log(
      {
        template: email.template,
        to: email.to.map(maskEmail),
        ...(this.settings.showLinks ? { link: mail.link } : {}),
      },
      "mail logged, not sent"
    )
  }
}

/**
 * The job's mail, drawn by `@acme/email` with every link starting at
 * `appUrl`. The props arrive off the queue as a record: `render` parses them
 * against the template before it draws a word, and props that do not fit
 * fail the same way on every attempt, so the job stops at once.
 */
async function rendered(
  email: OutboundEmail,
  appUrl: string
): Promise<RenderedEmail> {
  try {
    return await render(
      email.template,
      email.props as TemplateProps<TemplateName>,
      { appUrl }
    )
  } catch (error) {
    if (error instanceof EmailPropsError) {
      throw new MailDeliveryError(error.message, false, { cause: error })
    }
    throw error
  }
}

/**
 * Resend's `409 concurrent_idempotent_requests` is the same mail still in
 * flight under its key, which the next attempt finds finished; every other
 * `409` is the key reused for a different mail.
 */
const RETRYABLE_CONFLICTS = new Set(["concurrent_idempotent_requests"])

function notDelivered(template: TemplateName, error: unknown): unknown {
  if (!(error instanceof OutboundHttpError)) return error
  const name = resendField(error.body, "name")
  const retryable =
    error.retryable ||
    (error.status === 409 && name !== null && RETRYABLE_CONFLICTS.has(name))
  // Resend's `name` is a fixed code; its `message` may quote an address.
  return new MailDeliveryError(
    `The ${template} mail did not reach Resend: ${error.message}${name ? ` (${name})` : ""}`,
    retryable,
    { cause: error, retryAfterMs: error.retryAfterMs }
  )
}

/** A short snake_case field of Resend's JSON answer, or `null`. */
function resendField(body: string | undefined, field: "id" | "name") {
  try {
    const value: unknown = (JSON.parse(body ?? "") as Record<string, unknown>)[
      field
    ]
    return typeof value === "string" && /^[\w-]{1,64}$/.test(value)
      ? value
      : null
  } catch {
    return null
  }
}
