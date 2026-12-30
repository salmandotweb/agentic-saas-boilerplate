import { z } from "zod"

import { BILLING_INTERVAL, BILLING_STATUS, PLAN } from "../constants/enums.js"
import { SELF_SERVE_PLANS } from "../constants/plans.js"
import { timestampSchema, urlSchema } from "./common.js"

/**
 * `GET /workspaces/:workspaceId/billing` (scope 06): the plan and where the
 * subscription behind it stands, as the billing provider's webhooks last
 * reported it (ADR-011).
 */
export const billingSchema = z.strictObject({
  plan: z.enum(PLAN),
  status: z.enum(BILLING_STATUS),
  /** How often it renews; null with no subscription. */
  interval: z.enum(BILLING_INTERVAL).nullable(),
  /** When the paid period ends — its renewal, or the end of a cancelled one. */
  current_period_end: timestampSchema.nullable(),
  /** The provider knows this Workspace as a customer, so its portal can open. */
  has_customer: z.boolean(),
  /** This deployment has billing set up at all (its provider keys). */
  configured: z.boolean(),
})
export type Billing = z.infer<typeof billingSchema>

/**
 * `POST /workspaces/:workspaceId/billing/checkout`: a self-serve plan and
 * how often it renews. The answer is the provider's hosted checkout.
 */
export const createCheckoutSchema = z.strictObject({
  plan: z.enum(SELF_SERVE_PLANS),
  interval: z.enum(BILLING_INTERVAL),
})
export type CreateCheckout = z.infer<typeof createCheckoutSchema>

/**
 * A hosted page to send the owner to: the provider's checkout, or its
 * customer portal (`POST …/billing/portal`), where the subscription is
 * changed or cancelled.
 */
export const billingRedirectSchema = z.strictObject({
  // The web assigns it to `window.location`, so nothing but https.
  url: urlSchema.refine((url) => url.startsWith("https://"), {
    message: "Expected an https URL.",
  }),
})
export type BillingRedirect = z.infer<typeof billingRedirectSchema>
