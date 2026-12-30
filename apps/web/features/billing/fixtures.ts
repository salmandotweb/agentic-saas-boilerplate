import type { Billing } from "@acme/shared/schemas"

/**
 * FIXTURES — sample data only: the input of the Billing view's tests and of
 * the `/design-system` gallery. The page reads `GET …/billing`; each value
 * here is shaped exactly as it answers, one per state the page draws.
 */

/** A Workspace on Free that no payment provider has heard of. */
export const freeBilling: Billing = {
  plan: "free",
  status: "none",
  interval: null,
  current_period_end: null,
  has_customer: false,
  configured: true,
}

/** Pro, paid monthly, renewing. */
export const proBilling: Billing = {
  plan: "pro",
  status: "active",
  interval: "month",
  current_period_end: "2026-10-28T12:00:00.000Z",
  has_customer: true,
  configured: true,
}

/** Pro, yearly, cancelled in the portal: paid to the end of its period. */
export const cancellingBilling: Billing = {
  ...proBilling,
  status: "cancelled",
  interval: "year",
}

/** Pro in the provider's grace period: a renewal payment failed. */
export const failedRenewalBilling: Billing = {
  ...proBilling,
  status: "on_hold",
}

/** Free again, its subscription over, the portal still open for invoices. */
export const endedBilling: Billing = {
  ...freeBilling,
  status: "cancelled",
  has_customer: true,
}

/** A deployment with no payment provider set up. */
export const unconfiguredBilling: Billing = {
  ...freeBilling,
  configured: false,
}
