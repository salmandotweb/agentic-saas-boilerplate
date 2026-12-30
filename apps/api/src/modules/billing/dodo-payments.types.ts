import { z } from "zod"

/**
 * The parts of Dodo Payments' API billing reads (architecture 11), each
 * parsed at the boundary: a field the code relies on is checked where it
 * arrives, and everything else the provider sends is left alone.
 */

/**
 * An identifier the provider mints — `sub_…`, `cus_…`, `pdt_…` — and the
 * only shape the client puts in a request path.
 */
export const providerIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,256}$/)

/**
 * The provider's subscription states, as its API and its webhooks spell
 * them. `core/billing-state.ts` maps each onto `BILLING_STATUS` and a plan.
 */
export const PROVIDER_SUBSCRIPTION_STATUS = [
  "pending",
  "active",
  "on_hold",
  "paused",
  "cancelled",
  "failed",
  "expired",
  "past_due",
] as const
export type ProviderSubscriptionStatus =
  (typeof PROVIDER_SUBSCRIPTION_STATUS)[number]

/** A moment as the provider writes one, read as a `Date`. */
const providerMoment = z
  .string()
  .max(64)
  .refine((value) => Number.isFinite(Date.parse(value)), "Not a date-time")
  .transform((value) => new Date(value))

/** `GET /subscriptions/{subscription_id}`: what billing applies. */
export const dodoSubscriptionSchema = z
  .object({
    subscription_id: providerIdSchema,
    status: z.enum(PROVIDER_SUBSCRIPTION_STATUS),
    customer: z.object({ customer_id: providerIdSchema }),
    product_id: providerIdSchema,
    next_billing_date: providerMoment.nullish(),
    cancel_at_next_billing_date: z.boolean().nullish(),
    payment_frequency_interval: z.string().nullish(),
    metadata: z.record(z.string(), z.unknown()).nullish(),
  })
  .transform((value) => ({
    id: value.subscription_id,
    status: value.status,
    customerId: value.customer.customer_id,
    productId: value.product_id,
    nextBillingDate: value.next_billing_date ?? null,
    cancelAtNextBillingDate: value.cancel_at_next_billing_date ?? false,
    paymentFrequency: value.payment_frequency_interval ?? null,
    metadata: value.metadata ?? {},
  }))

export type DodoSubscription = z.output<typeof dodoSubscriptionSchema>

/** `POST /checkouts`: the session and the hosted page to send the owner to. */
export const dodoCheckoutSchema = z.object({
  session_id: providerIdSchema,
  checkout_url: z.url(),
})

/** `POST /customers/{customer_id}/customer-portal/session`. */
export const dodoPortalSchema = z.object({ link: z.url() })

/**
 * A call to the provider that did not give billing what it asked for.
 * `unavailable` may pass — a timeout, a reset, a `5xx`, a `408`, a `429` or
 * the host's open circuit, which also carries `retryAfterMs` — while
 * `rejected` (another `4xx`) and `invalid_response` (an answer that does not
 * parse, or a hosted link off the provider's domain) will not. The message
 * names the call, never a key, a body or a link.
 */
export class DodoPaymentsError extends Error {
  readonly status: number | undefined
  readonly retryAfterMs: number | undefined

  constructor(
    readonly kind: "unavailable" | "rejected" | "invalid_response",
    message: string,
    details: { status?: number; retryAfterMs?: number; cause?: unknown } = {}
  ) {
    super(message, { cause: details.cause })
    this.name = "DodoPaymentsError"
    this.status = details.status
    this.retryAfterMs = details.retryAfterMs
  }

  get retryable(): boolean {
    return this.kind === "unavailable"
  }
}
