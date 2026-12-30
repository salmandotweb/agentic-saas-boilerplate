import { createHmac, timingSafeEqual } from "node:crypto"

import { billingConfig } from "./billing.config.js"

/** Request headers as Node hands them over: a repeated one is an array. */
export type WebhookHeaders = Record<string, string | string[] | undefined>

/** A delivery whose signature held, and whose body reads as an event. */
export interface VerifiedWebhook {
  /** `webhook-id`: the event's id, the same on every delivery of it. */
  id: string
  /** `subscription.active`, `payment.succeeded`, … */
  type: string
  /** The whole body, parsed, as signed and sent: what `billing_events` keeps. */
  payload: Record<string, unknown>
}

/**
 * Why a delivery was refused: its signature (`signature`: missing or
 * repeated headers, a stale or future timestamp, no signature that matches)
 * or, once authentic, its body (`payload`: not an event). The message says
 * which check failed and never quotes a header or the body.
 */
export class DodoWebhookError extends Error {
  constructor(
    readonly kind: "signature" | "payload",
    message: string
  ) {
    super(message)
    this.name = "DodoWebhookError"
  }
}

const SIGNATURE_HEADERS = [
  "webhook-id",
  "webhook-timestamp",
  "webhook-signature",
] as const

/**
 * A message id as Standard Webhooks senders mint one (`msg_…`): letters,
 * digits and a few marks, never a space or a `:`, which a BullMQ job id —
 * `billing-event/<id>` — may not carry.
 */
const MESSAGE_ID = /^[A-Za-z0-9_.~=+/-]{1,255}$/

/**
 * Verifies a Dodo Payments webhook as Standard Webhooks signs one, over the
 * bytes that arrived — parsing and re-serialising the JSON first would break
 * a signature that was good — before anything is read from it (architecture
 * 11, § The webhook):
 *
 * - exactly one `webhook-id`, `webhook-timestamp` and `webhook-signature`;
 * - a timestamp within `billingConfig.webhookToleranceSeconds` of `now`,
 *   either way, so a captured delivery cannot be replayed later;
 * - an HMAC-SHA256 of `{id}.{timestamp}.{body}` under the endpoint's secret
 *   (`whsec_` and base64) that equals one of the space-separated `v1,…`
 *   signatures, compared in constant time — a sender rotating its secret
 *   signs with both;
 * - then a body that parses as an event: an object with a `type` and an
 *   object of `data`.
 *
 * The id is the event's, so a redelivery verifies to the same one, which is
 * what stores it once.
 */
export function verifyDodoWebhook(
  secret: string,
  rawBody: Buffer,
  headers: WebhookHeaders,
  now: number = Date.now()
): VerifiedWebhook {
  const [id, timestamp, signatures] = SIGNATURE_HEADERS.map((name) => {
    const value = headers[name]
    if (
      typeof value !== "string" ||
      value.length === 0 ||
      value.length > billingConfig.webhookHeaderMaxLength
    ) {
      throw new DodoWebhookError(
        "signature",
        `The ${name} header is missing, repeated or too long.`
      )
    }
    return value
  }) as [string, string, string]

  if (!MESSAGE_ID.test(id)) {
    throw new DodoWebhookError("signature", "The webhook-id is malformed.")
  }
  if (!/^\d{1,12}$/.test(timestamp)) {
    throw new DodoWebhookError(
      "signature",
      "The webhook-timestamp is not a number of seconds."
    )
  }
  const skew = Math.abs(Math.floor(now / 1000) - Number(timestamp))
  if (skew > billingConfig.webhookToleranceSeconds) {
    throw new DodoWebhookError(
      "signature",
      "The webhook-timestamp is outside the tolerance."
    )
  }

  const expected = signatureOf(secret, id, timestamp, rawBody)
  const matches = signatures.split(" ").some((entry) => {
    const [version, value] = entry.split(",", 2)
    if (version !== "v1" || !value) return false
    const given = Buffer.from(value, "base64")
    return given.length === expected.length && timingSafeEqual(given, expected)
  })
  if (!matches) {
    throw new DodoWebhookError(
      "signature",
      "No webhook-signature matches the body."
    )
  }

  return { id, ...eventOf(rawBody) }
}

/**
 * A delivery's `v1` signature as Standard Webhooks writes it in
 * `webhook-signature`: `v1,` and the base64 HMAC-SHA256 of
 * `{id}.{timestamp}.{body}` under the endpoint's secret. What a sender signs
 * with — the spec signs its fixtures with it, and holds it to the Standard
 * Webhooks reference vector.
 */
export function webhookSignature(
  secret: string,
  id: string,
  timestamp: string,
  body: Buffer | string
): string {
  return `v1,${signatureOf(secret, id, timestamp, body).toString("base64")}`
}

function signatureOf(
  secret: string,
  id: string,
  timestamp: string,
  body: Buffer | string
): Buffer {
  return createHmac("sha256", signingKey(secret))
    .update(`${id}.${timestamp}.`)
    .update(body)
    .digest()
}

/** The endpoint's secret as key bytes: `whsec_` is a label, base64 the key. */
function signingKey(secret: string): Buffer {
  const encoded = secret.startsWith("whsec_") ? secret.slice(6) : secret
  return Buffer.from(encoded, "base64")
}

function eventOf(rawBody: Buffer): Omit<VerifiedWebhook, "id"> {
  let payload: unknown
  try {
    payload = JSON.parse(rawBody.toString("utf8"))
  } catch {
    throw new DodoWebhookError("payload", "The event is not JSON.")
  }
  if (!isRecord(payload)) {
    throw new DodoWebhookError("payload", "The event is not a JSON object.")
  }
  const { type, data } = payload
  if (
    typeof type !== "string" ||
    type.length === 0 ||
    type.length > billingConfig.eventTypeMaxLength ||
    !isRecord(data)
  ) {
    throw new DodoWebhookError(
      "payload",
      "The event has no type, or no data object."
    )
  }
  return { type, payload }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
