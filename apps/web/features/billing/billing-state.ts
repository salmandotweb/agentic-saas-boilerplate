import type { BillingStatus } from "@acme/shared/constants/enums"
import type { Billing } from "@acme/shared/schemas"

import { proIntervalCopy } from "@/features/marketing/content"

/**
 * What Settings → Billing says about a Workspace's subscription (scope 06),
 * as plain functions of `GET …/billing`: its status as a label and a tone,
 * how often it renews, the date that matters, a sentence when there is
 * something to do, and which hosted page the owner is offered. The API
 * decides what is allowed; this decides only what the page offers.
 */

export const billingConfig = {
  /**
   * How often the page asks again while a checkout finishes — in a hidden
   * tab too, so a minute spent elsewhere is a minute of asking.
   */
  pollMs: 2_000,
  /**
   * How long it asks before it says the payment is taking a while; it then
   * asks once more, and again each time the owner comes back to the tab.
   */
  pollForMs: 60_000,
} as const

/** A status badge's tint: a note, never a fill (`Badge`). */
export type StatusTone = "success" | "warning" | "destructive" | "mono"

export interface BillingDetails {
  /** The subscription's state in words; null before there is one. */
  status: { label: string; tone: StatusTone } | null
  /** "Monthly" or "Yearly", while it renews. */
  interval: string | null
  /** The date that matters: when it renews, or when a cancelled one ends. */
  period: { label: string; iso: string } | null
  /** What the reader should know or do next, in a sentence. */
  note: string | null
}

const NOTHING: BillingDetails = {
  status: null,
  interval: null,
  period: null,
  note: null,
}

/**
 * The subscription as the page shows it. A Workspace on a paid plan whose
 * subscription is `on_hold` is in the provider's grace period — a renewal
 * failed and Pro stays until it is paid or given up — and one `cancelled`
 * while still paid is running out its period; on Free, the same states are
 * over.
 */
export function billingDetails(billing: Billing): BillingDetails {
  const paid = billing.plan !== "free"
  const interval = billing.interval
    ? proIntervalCopy[billing.interval].label
    : null
  const end = billing.current_period_end
  switch (billing.status) {
    case "none":
      return NOTHING
    case "pending":
      return {
        status: { label: "Payment pending", tone: "warning" },
        interval,
        period: null,
        note: "Your first payment is being confirmed.",
      }
    case "active":
      return {
        status: { label: "Active", tone: "success" },
        interval,
        period: end ? { label: "Renews on", iso: end } : null,
        note: null,
      }
    case "on_hold":
      return paid
        ? {
            status: { label: "Payment failed", tone: "warning" },
            interval,
            period: null,
            note: "A renewal payment failed. Update your payment method to keep Pro.",
          }
        : {
            status: { label: "On hold", tone: "destructive" },
            interval,
            period: null,
            note: "Your subscription is on hold. Update your payment method to get Pro back.",
          }
    case "cancelled":
      return paid && end
        ? {
            status: { label: "Cancelled", tone: "warning" },
            interval,
            period: { label: "Ends on", iso: end },
            note: "Pro stays until then, and won't renew.",
          }
        : { ...NOTHING, status: { label: "Cancelled", tone: "mono" } }
    case "failed":
      return {
        ...NOTHING,
        status: { label: "Payment failed", tone: "destructive" },
        note: "The payment didn't go through, so the plan didn't change.",
      }
    case "expired":
      return { ...NOTHING, status: { label: "Ended", tone: "mono" } }
  }
}

/**
 * The statuses in which a subscription may still charge: the API refuses a
 * second checkout while one stands, so the page offers the portal instead.
 */
const MAY_CHARGE: Record<BillingStatus, boolean> = {
  none: false,
  pending: true,
  active: true,
  on_hold: true,
  cancelled: false,
  failed: false,
  expired: false,
}

/** What the owner is offered; anyone else is offered neither. */
export interface OwnerOffer {
  /** Buy Pro: on Free, with no subscription that may still charge. */
  upgrade: boolean
  /** The provider's portal: once it knows the Workspace as a customer. */
  manage: boolean
}

export function ownerOffer(billing: Billing): OwnerOffer {
  if (!billing.configured) return { upgrade: false, manage: false }
  return {
    upgrade: billing.plan === "free" && !MAY_CHARGE[billing.status],
    manage: billing.has_customer,
  }
}

/**
 * A return from the provider's checkout, as it stands with the Workspace on
 * screen: the API sends the owner back with `?checkout=done` and
 * `&workspace=` the `ws_` id the checkout was for, so it is `this`
 * Workspace's, an `other` one's — an owner of two may have switched
 * meanwhile — or none (`null`): no return, or one that names no Workspace.
 */
export type CheckoutReturn = "this" | "other" | null

export function checkoutReturnFor(
  query: {
    checkout?: string | string[] | undefined
    workspace?: string | string[] | undefined
  },
  workspaceId: string
): CheckoutReturn {
  if (query.checkout !== "done" || typeof query.workspace !== "string") {
    return null
  }
  return query.workspace === workspaceId ? "this" : "other"
}

/**
 * Whether a return waits for the provider's webhook at all: it is this
 * Workspace's, billing is set up, and the page arrived on Free. The webhook,
 * not the return, is what changes the plan (ADR-011).
 */
export function awaitsCheckout(
  returned: CheckoutReturn,
  initial: Billing
): boolean {
  return returned === "this" && initial.configured && initial.plan === "free"
}

/**
 * How a checkout the page waits on stands, by what `GET …/billing` says now
 * against what it said when the page arrived: `upgraded` once the plan has
 * left Free; `failed` once the subscription has moved to a state that can no
 * longer charge — failed, expired or cancelled — so it will not upgrade;
 * else still `waiting`.
 */
export function checkoutOutcome(
  initial: Billing,
  current: Billing
): "waiting" | "upgraded" | "failed" {
  if (current.plan !== "free") return "upgraded"
  if (current.status !== initial.status && !MAY_CHARGE[current.status]) {
    return "failed"
  }
  return "waiting"
}
