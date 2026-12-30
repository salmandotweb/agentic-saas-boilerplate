import {
  type Billing,
  type BillingRedirect,
  billingRedirectSchema,
  billingSchema,
} from "@acme/shared/schemas"
import { z } from "zod"

import { planOf } from "../../workspaces/core/plan-limits.js"
import type { WorkspaceBillingRow } from "../billing.repository.js"

/**
 * `GET …/billing` as the wire renders it, checked against the shared
 * schema: the plan, where its subscription stands as the provider last
 * reported it, and whether this deployment sells anything at all. The
 * provider's ids stay on the server; `has_customer` says the portal can
 * open.
 */
export function toBillingDto(
  row: WorkspaceBillingRow,
  configured: boolean
): Billing {
  return billingSchema.parse({
    plan: planOf(row.plan),
    status: row.billingStatus,
    interval: row.billingInterval,
    current_period_end: row.currentPeriodEnd?.toISOString() ?? null,
    has_customer: row.billingCustomerId !== null,
    configured,
  })
}

/** A hosted page's link — checkout or the portal — as the wire renders it. */
export function toBillingRedirectDto(redirect: {
  url: string
}): BillingRedirect {
  return billingRedirectSchema.parse(redirect)
}

/**
 * What `POST /webhooks/dodo` answers the provider — server to server, so it
 * is the API's own shape, not a shared one: the event it now holds, and
 * whether it held it already.
 */
export const webhookReceiptSchema = z.strictObject({
  id: z.string(),
  duplicate: z.boolean(),
})
