import type {
  BillingInterval,
  BillingStatus,
  Plan,
} from "@acme/shared/constants/enums"

import type {
  DodoSubscription,
  ProviderSubscriptionStatus,
} from "../dodo-payments.types.js"

/**
 * What a Workspace's plan and billing columns become when the provider
 * reports on its subscription (scope 06, architecture 11), as plain
 * functions: the worker applies them, the checkout route asks one of them
 * whether a checkout may start, and `billing-state.spec.ts` is their table.
 */

/**
 * Each provider state as it is stored (`billing_status`) and whether it
 * pays for Pro. Pro is what is paid for:
 *
 * - `active` pays;
 * - `past_due` — a renewal failed and the provider's grace period is running,
 *   during which the customer keeps access — still pays, and is stored as
 *   `on_hold` so the owner sees the payment needs fixing;
 * - `on_hold` — the renewal failed past any grace, and the subscription will
 *   not renew until a payment goes through — and `paused` pay nothing, so the
 *   Workspace is on Free until the provider reports `active` again;
 * - `pending` has not been paid yet, and `cancelled`, `failed` and `expired`
 *   are over.
 */
export const PROVIDER_STATES: Readonly<
  Record<ProviderSubscriptionStatus, { status: BillingStatus; paid: boolean }>
> = {
  pending: { status: "pending", paid: false },
  active: { status: "active", paid: true },
  past_due: { status: "on_hold", paid: true },
  on_hold: { status: "on_hold", paid: false },
  paused: { status: "on_hold", paid: false },
  cancelled: { status: "cancelled", paid: false },
  failed: { status: "failed", paid: false },
  expired: { status: "expired", paid: false },
}

/**
 * The stored states in which a subscription may still charge: a checkout is
 * refused while one stands, since a second would bill the Workspace twice.
 */
const LIVE_STATUSES: ReadonlySet<BillingStatus> = new Set([
  "pending",
  "active",
  "on_hold",
])

/** A Workspace's billing as stored, which each decision starts from. */
export interface StoredBilling {
  plan: Plan
  customerId: string | null
  subscriptionId: string | null
  status: BillingStatus
}

/** What applying a subscription writes to the Workspace. */
export interface BillingChange {
  plan: Plan
  billingCustomerId: string
  billingSubscriptionId: string
  billingStatus: BillingStatus
  billingInterval: BillingInterval | null
  currentPeriodEnd: Date | null
}

export type BillingDecision =
  { apply: true; change: BillingChange } | { apply: false; reason: string }

/**
 * Whether the Workspace holds a subscription another one must not displace:
 * one that may still charge, or a Pro still paid for.
 */
export function holdsSubscription(stored: StoredBilling): boolean {
  return (
    stored.subscriptionId !== null &&
    (stored.plan === "pro" || LIVE_STATUSES.has(stored.status))
  )
}

/**
 * The provider's word on one of the Workspace's subscriptions, applied —
 * `interval` is how often its product renews when it is one of Pro's two
 * (`DodoPaymentsClient.intervalOf`), else null.
 *
 * - The Workspace's own subscription applies whatever its product: a price
 *   moved to a new product must not strand its old subscribers on Pro.
 * - Another subscription becomes the Workspace's only when it is for Pro,
 *   and — while the Workspace still holds one that may charge — only once it
 *   is paid, and only when it is the same customer's: a second checkout's
 *   `pending` or `failed` cannot take a paid Pro away, and no one else's
 *   subscription can take the place of the one the Workspace pays for,
 *   leaving that one charging where its owner's portal no longer reaches.
 *   A checkout for a Workspace that has a customer is always that
 *   customer's (`BillingService.checkout`). Until it is paid it changes the
 *   columns, never the plan.
 * - The plan follows `PROVIDER_STATES`, except Enterprise, which is a
 *   contract set by hand: billing never moves a Workspace onto it or off it.
 * - An `active` subscription the owner cancelled in the portal is still paid
 *   until its period ends, when the provider reports `cancelled`: it is
 *   stored `cancelled` with its end as `current_period_end`, and stays Pro.
 */
export function decideBilling(
  stored: StoredBilling,
  subscription: DodoSubscription,
  interval: BillingInterval | null
): BillingDecision {
  const state = PROVIDER_STATES[subscription.status]
  const own = subscription.id === stored.subscriptionId
  if (!own) {
    if (interval === null) {
      return { apply: false, reason: "not a subscription to Pro" }
    }
    if (holdsSubscription(stored) && !state.paid) {
      return {
        apply: false,
        reason:
          "the Workspace's own subscription stands until this one is paid",
      }
    }
    if (
      holdsSubscription(stored) &&
      subscription.customerId !== stored.customerId
    ) {
      return {
        apply: false,
        reason:
          "the Workspace's own subscription stands against another customer's",
      }
    }
  }
  const endsAtPeriodEnd =
    subscription.status === "active" && subscription.cancelAtNextBillingDate
  return {
    apply: true,
    change: {
      plan: own || state.paid ? nextPlan(stored.plan, state.paid) : stored.plan,
      billingCustomerId: subscription.customerId,
      billingSubscriptionId: subscription.id,
      billingStatus: endsAtPeriodEnd ? "cancelled" : state.status,
      billingInterval:
        interval ?? intervalOfFrequency(subscription.paymentFrequency),
      currentPeriodEnd: subscription.nextBillingDate,
    },
  }
}

/** Pro while paid, Free once not; Enterprise is never billing's to change. */
export function nextPlan(current: Plan, paid: boolean): Plan {
  if (current === "enterprise") return current
  return paid ? "pro" : "free"
}

/**
 * Why the owner may not start a checkout now, or null when they may: only a
 * Workspace on Free, with no subscription that may still charge, buys Pro.
 */
export function checkoutRefusal(stored: StoredBilling): string | null {
  if (stored.plan === "enterprise") {
    return "This workspace is on Enterprise. Contact us to change its plan."
  }
  if (stored.plan === "pro") {
    return "This workspace is already on Pro. Manage it from the billing portal."
  }
  if (LIVE_STATUSES.has(stored.status)) {
    return "This workspace already has a subscription. Update it from the billing portal."
  }
  return null
}

/** The provider's `payment_frequency_interval`, for a product not Pro's. */
function intervalOfFrequency(frequency: string | null): BillingInterval | null {
  if (frequency === "Month") return "month"
  if (frequency === "Year") return "year"
  return null
}

/**
 * The ids an event's `data` names: the subscription and the customer it
 * concerns, and the Workspace reference its checkout carried
 * (`metadata.workspace_id`, a `ws_` id, and `metadata.workspace_sig`, which
 * `WorkspaceReferences.resolve` verifies). Each is null where the event has
 * none; nothing here trusts one to be well formed, or a reference to be
 * genuine.
 */
export function eventSubjects(payload: Record<string, unknown>): {
  subscriptionId: string | null
  customerId: string | null
  workspaceId: string | null
  workspaceSignature: string | null
} {
  const data = recordOf(payload["data"])
  const customer = recordOf(data["customer"])
  const metadata = recordOf(data["metadata"])
  return {
    subscriptionId: stringOf(data["subscription_id"]),
    customerId:
      stringOf(customer["customer_id"]) ?? stringOf(data["customer_id"]),
    workspaceId: stringOf(metadata["workspace_id"]),
    workspaceSignature: stringOf(metadata["workspace_sig"]),
  }
}

/**
 * What `billing_events.payload` keeps of an event: the ids `eventSubjects`
 * reads, in the shape it reads them, and nothing else. The worker applies
 * the subscription as the provider holds it when the event is applied, so
 * the event's own copy of the customer — an email address, a name, a
 * billing address — is never stored, and no account deletion has to find it.
 * The Workspace reference's signature is kept beside its id: it is no one's
 * personal data, and without it the reference could not be verified.
 */
export function storedEventPayload(
  payload: Record<string, unknown>
): Record<string, unknown> {
  const { subscriptionId, customerId, workspaceId, workspaceSignature } =
    eventSubjects(payload)
  const data: Record<string, unknown> = {}
  if (subscriptionId !== null) data["subscription_id"] = subscriptionId
  if (customerId !== null) data["customer_id"] = customerId
  if (workspaceId !== null) {
    data["metadata"] = {
      workspace_id: workspaceId,
      ...(workspaceSignature === null
        ? {}
        : { workspace_sig: workspaceSignature }),
    }
  }
  return { data }
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function stringOf(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= 256
    ? value
    : null
}
