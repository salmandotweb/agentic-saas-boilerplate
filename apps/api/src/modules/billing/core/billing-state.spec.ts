import { PLAN } from "@acme/shared/constants/enums"

import type { DodoSubscription } from "../dodo-payments.types.js"
import {
  checkoutRefusal,
  decideBilling,
  eventSubjects,
  storedEventPayload,
  holdsSubscription,
  nextPlan,
  PROVIDER_STATES,
  type StoredBilling,
} from "./billing-state.js"

/**
 * The provider's word, applied (scope 06, architecture 11 § Applying an
 * event): which state each provider status is stored as, which plan it
 * leaves, when another subscription may take a Workspace's place, and when
 * the owner may start a checkout.
 */

const FREE: StoredBilling = {
  plan: "free",
  customerId: null,
  subscriptionId: null,
  status: "none",
}

const RENEWS = new Date("2026-10-28T12:00:00Z")

function subscription(
  overrides: Partial<DodoSubscription> = {}
): DodoSubscription {
  return {
    id: "sub_1",
    status: "active",
    customerId: "cus_1",
    productId: "pdt_monthly",
    nextBillingDate: RENEWS,
    cancelAtNextBillingDate: false,
    paymentFrequency: "Month",
    metadata: {},
    ...overrides,
  }
}

/** A Workspace whose subscription `sub_1` the provider last reported as `status`. */
function holding(
  status: StoredBilling["status"],
  plan: StoredBilling["plan"] = status === "active" ? "pro" : "free"
): StoredBilling {
  return { plan, customerId: "cus_1", subscriptionId: "sub_1", status }
}

describe("PROVIDER_STATES", () => {
  it.each([
    ["active", "active", true],
    ["past_due", "on_hold", true],
    ["on_hold", "on_hold", false],
    ["paused", "on_hold", false],
    ["pending", "pending", false],
    ["cancelled", "cancelled", false],
    ["failed", "failed", false],
    ["expired", "expired", false],
  ] as const)(
    "stores %s as %s, and it %s for Pro",
    (provider, stored, paid) => {
      expect(PROVIDER_STATES[provider]).toEqual({ status: stored, paid })
    }
  )
})

describe("decideBilling", () => {
  it("upgrades a Workspace on Free when its first subscription is paid", () => {
    expect(decideBilling(FREE, subscription(), "month")).toEqual({
      apply: true,
      change: {
        plan: "pro",
        billingCustomerId: "cus_1",
        billingSubscriptionId: "sub_1",
        billingStatus: "active",
        billingInterval: "month",
        currentPeriodEnd: RENEWS,
      },
    })
  })

  it("records a first subscription that is not paid yet, and leaves the plan", () => {
    for (const status of ["pending", "failed"] as const) {
      const decision = decideBilling(FREE, subscription({ status }), "year")
      expect(decision).toMatchObject({
        apply: true,
        change: {
          plan: "free",
          billingStatus: status,
          billingInterval: "year",
        },
      })
    }
    // Pro set by hand, which a checkout never started, is not billing's to lower.
    const byHand: StoredBilling = { ...FREE, plan: "pro" }
    expect(
      decideBilling(byHand, subscription({ status: "pending" }), "month")
    ).toMatchObject({ apply: true, change: { plan: "pro" } })
  })

  it.each([
    ["cancelled", "cancelled"],
    ["expired", "expired"],
    ["failed", "failed"],
    ["on_hold", "on_hold"],
    ["paused", "on_hold"],
  ] as const)(
    "downgrades Pro to Free when its subscription is %s",
    (status, stored) => {
      expect(
        decideBilling(holding("active"), subscription({ status }), "month")
      ).toMatchObject({
        apply: true,
        change: { plan: "free", billingStatus: stored },
      })
    }
  )

  it("keeps Pro through the provider's grace period, and shows the payment needs fixing", () => {
    expect(
      decideBilling(
        holding("active"),
        subscription({ status: "past_due" }),
        "month"
      )
    ).toMatchObject({
      apply: true,
      change: { plan: "pro", billingStatus: "on_hold" },
    })
  })

  it("restores Pro once a held subscription is paid again", () => {
    expect(
      decideBilling(holding("on_hold", "free"), subscription(), "month")
    ).toMatchObject({
      apply: true,
      change: { plan: "pro", billingStatus: "active" },
    })
  })

  it("keeps Pro to the end of a period the owner cancelled, and says it ends then", () => {
    expect(
      decideBilling(
        holding("active"),
        subscription({ cancelAtNextBillingDate: true }),
        "month"
      )
    ).toMatchObject({
      apply: true,
      change: {
        plan: "pro",
        billingStatus: "cancelled",
        currentPeriodEnd: RENEWS,
      },
    })
    // …and ends it when the provider reports the cancellation took effect.
    expect(
      decideBilling(
        holding("cancelled", "pro"),
        subscription({ status: "cancelled", cancelAtNextBillingDate: true }),
        "month"
      )
    ).toMatchObject({
      apply: true,
      change: { plan: "free", billingStatus: "cancelled" },
    })
  })

  it("never moves a Workspace onto Enterprise or off it", () => {
    const enterprise: StoredBilling = {
      ...holding("active"),
      plan: "enterprise",
    }
    for (const status of ["active", "cancelled", "expired"] as const) {
      expect(
        decideBilling(enterprise, subscription({ status }), "month")
      ).toMatchObject({ apply: true, change: { plan: "enterprise" } })
    }
    expect(nextPlan("enterprise", false)).toBe("enterprise")
    expect(nextPlan("free", true)).toBe("pro")
    expect(nextPlan("pro", false)).toBe("free")
  })

  it("applies the Workspace's own subscription whatever its product, so a moved price strands no one", () => {
    expect(
      decideBilling(
        holding("active"),
        subscription({
          status: "cancelled",
          productId: "pdt_old_price",
          paymentFrequency: "Year",
        }),
        null
      )
    ).toMatchObject({
      apply: true,
      change: {
        plan: "free",
        billingStatus: "cancelled",
        billingInterval: "year",
      },
    })
  })

  it("takes no other subscription that is not for Pro", () => {
    expect(
      decideBilling(
        FREE,
        subscription({ id: "sub_addon", productId: "pdt_addon" }),
        null
      )
    ).toEqual({ apply: false, reason: "not a subscription to Pro" })
  })

  it("lets no second checkout's unpaid subscription displace a live one", () => {
    for (const stored of [
      holding("active"),
      holding("on_hold", "free"),
      holding("pending"),
    ]) {
      for (const status of ["pending", "failed", "on_hold"] as const) {
        expect(
          decideBilling(stored, subscription({ id: "sub_2", status }), "month"),
          `${stored.status} then ${status}`
        ).toMatchObject({ apply: false })
      }
    }
    // Paid and the same customer's, it takes the Workspace's place: the
    // newest paid subscription is its own.
    expect(
      decideBilling(holding("active"), subscription({ id: "sub_2" }), "year")
    ).toMatchObject({
      apply: true,
      change: {
        plan: "pro",
        billingSubscriptionId: "sub_2",
        billingCustomerId: "cus_1",
      },
    })
  })

  it("lets no other customer's subscription, paid or not, displace the one the Workspace holds", () => {
    // Else a stranger's subscription would take its place, then drop it to
    // Free when cancelled, while the Workspace's own went on charging.
    for (const stored of [
      holding("active"),
      holding("on_hold", "free"),
      holding("pending"),
      holding("cancelled", "pro"),
    ]) {
      for (const status of ["active", "past_due"] as const) {
        expect(
          decideBilling(
            stored,
            subscription({ id: "sub_2", customerId: "cus_2", status }),
            "month"
          ),
          `${stored.status} then another customer's ${status}`
        ).toEqual({
          apply: false,
          reason:
            "the Workspace's own subscription stands against another customer's",
        })
      }
    }
    // With nothing held, a first subscription is whoever's pays for it.
    expect(
      decideBilling(
        holding("cancelled", "free"),
        subscription({ id: "sub_2", customerId: "cus_2" }),
        "month"
      )
    ).toMatchObject({
      apply: true,
      change: { plan: "pro", billingCustomerId: "cus_2" },
    })
  })

  it("takes a new subscription once the old one has ended", () => {
    for (const ended of ["cancelled", "expired", "failed"] as const) {
      expect(
        decideBilling(
          holding(ended, "free"),
          subscription({ id: "sub_2", status: "pending" }),
          "month"
        )
      ).toMatchObject({
        apply: true,
        change: {
          plan: "free",
          billingSubscriptionId: "sub_2",
          billingStatus: "pending",
        },
      })
    }
  })
})

describe("holdsSubscription", () => {
  it("is a subscription that may still charge, or Pro still paid for", () => {
    expect(holdsSubscription(FREE)).toBe(false)
    expect(holdsSubscription(holding("active"))).toBe(true)
    expect(holdsSubscription(holding("pending"))).toBe(true)
    expect(holdsSubscription(holding("on_hold", "free"))).toBe(true)
    expect(holdsSubscription(holding("cancelled", "pro"))).toBe(true)
    expect(holdsSubscription(holding("cancelled", "free"))).toBe(false)
    expect(holdsSubscription({ ...FREE, plan: "pro" })).toBe(false)
  })
})

describe("checkoutRefusal", () => {
  it("lets a Workspace on Free with nothing that may charge buy Pro", () => {
    for (const status of ["none", "cancelled", "failed", "expired"] as const) {
      expect(checkoutRefusal({ ...holding(status, "free") }), status).toBeNull()
    }
  })

  it("refuses while a subscription may still charge, and on a paid plan", () => {
    expect(checkoutRefusal(holding("pending", "free"))).toMatch(
      /already has a subscription/
    )
    expect(checkoutRefusal(holding("on_hold", "free"))).toMatch(
      /already has a subscription/
    )
    expect(checkoutRefusal(holding("active"))).toMatch(/already on Pro/)
    expect(checkoutRefusal({ ...FREE, plan: "pro" })).toMatch(/already on Pro/)
    expect(checkoutRefusal({ ...FREE, plan: "enterprise" })).toMatch(
      /Enterprise/
    )
  })

  it("has a word for every plan", () => {
    for (const plan of PLAN) {
      const refusal = checkoutRefusal({ ...FREE, plan })
      expect(refusal === null, plan).toBe(plan === "free")
    }
  })
})

describe("eventSubjects", () => {
  it("reads the subscription, the customer and the Workspace an event names", () => {
    expect(
      eventSubjects({
        type: "subscription.active",
        data: {
          subscription_id: "sub_1",
          customer: { customer_id: "cus_1" },
          metadata: {
            workspace_id: "ws_01j9xk3m4np6q7r8s9t0v1w2x3",
            workspace_sig: "signed",
          },
        },
      })
    ).toEqual({
      subscriptionId: "sub_1",
      customerId: "cus_1",
      workspaceId: "ws_01j9xk3m4np6q7r8s9t0v1w2x3",
      workspaceSignature: "signed",
    })
  })

  it("reads nothing it cannot trust as an id", () => {
    expect(
      eventSubjects({
        type: "payment.succeeded",
        data: { subscription_id: null, customer: "cus_1", metadata: [] },
      })
    ).toEqual({
      subscriptionId: null,
      customerId: null,
      workspaceId: null,
      workspaceSignature: null,
    })
    expect(eventSubjects({ type: "x", data: "nope" })).toEqual({
      subscriptionId: null,
      customerId: null,
      workspaceId: null,
      workspaceSignature: null,
    })
  })
})

describe("storedEventPayload", () => {
  const event = {
    business_id: "bus_1",
    type: "subscription.active",
    data: {
      subscription_id: "sub_1",
      customer: {
        customer_id: "cus_1",
        email: "owner@example.com",
        name: "Owner",
      },
      billing: { street: "1 Main Street", zipcode: "10001" },
      metadata: {
        workspace_id: "ws_01j9xk3m4np6q7r8s9t0v1w2x3",
        workspace_sig: "signed",
        note: "x",
      },
    },
  }

  it("keeps the ids the worker reads, the reference's signature among them, and none of the customer's details", () => {
    const stored = storedEventPayload(event)
    expect(stored).toEqual({
      data: {
        subscription_id: "sub_1",
        customer_id: "cus_1",
        metadata: {
          workspace_id: "ws_01j9xk3m4np6q7r8s9t0v1w2x3",
          workspace_sig: "signed",
        },
      },
    })
    expect(JSON.stringify(stored)).not.toMatch(/owner@example\.com|Main/)
    expect(eventSubjects(stored)).toEqual(eventSubjects(event))
  })

  it("keeps nothing of an event that names no subscription, customer or Workspace", () => {
    expect(
      storedEventPayload({
        type: "payment.succeeded",
        data: { payment_id: "pay_1", customer: { email: "a@example.com" } },
      })
    ).toEqual({ data: {} })
  })
})
