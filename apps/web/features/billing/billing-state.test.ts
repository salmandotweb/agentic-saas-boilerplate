import { BILLING_STATUS, PLAN } from "@acme/shared/constants/enums"
import { describe, expect, it } from "vitest"

import {
  awaitsCheckout,
  billingDetails,
  checkoutOutcome,
  checkoutReturnFor,
  ownerOffer,
} from "./billing-state"
import {
  cancellingBilling,
  endedBilling,
  failedRenewalBilling,
  freeBilling,
  proBilling,
  unconfiguredBilling,
} from "./fixtures"

/** The statuses in which a subscription may still charge, and those it is over in. */
const MAY_CHARGE = BILLING_STATUS.filter(
  (status) =>
    status === "pending" || status === "active" || status === "on_hold"
)
const OVER = BILLING_STATUS.filter(
  (status) =>
    status === "cancelled" || status === "failed" || status === "expired"
)

/**
 * What Settings → Billing offers and says (scope 06), as the API's answer
 * leaves it: the API refuses whatever the page would wrongly offer, so this
 * only keeps the page from offering it.
 */

describe("ownerOffer", () => {
  it("offers Pro from Free when nothing may still charge", () => {
    expect(ownerOffer(freeBilling)).toEqual({ upgrade: true, manage: false })
    expect(ownerOffer(endedBilling)).toEqual({ upgrade: true, manage: true })
    for (const status of OVER) {
      expect(ownerOffer({ ...freeBilling, status }).upgrade, status).toBe(true)
    }
  })

  it("offers the portal instead while a subscription may still charge", () => {
    for (const status of MAY_CHARGE) {
      expect(
        ownerOffer({ ...freeBilling, status, has_customer: true }),
        status
      ).toEqual({ upgrade: false, manage: true })
    }
    expect(ownerOffer(proBilling)).toEqual({ upgrade: false, manage: true })
    expect(ownerOffer({ ...proBilling, plan: "enterprise" }).upgrade).toBe(
      false
    )
  })

  it("offers nothing on a deployment with no billing", () => {
    expect(ownerOffer(unconfiguredBilling)).toEqual({
      upgrade: false,
      manage: false,
    })
    expect(ownerOffer({ ...proBilling, configured: false }).manage).toBe(false)
  })
})

describe("billingDetails", () => {
  it("has a reading for every status, on Free and on Pro", () => {
    for (const status of BILLING_STATUS) {
      for (const plan of PLAN.filter((plan) => plan !== "enterprise")) {
        const details = billingDetails({ ...proBilling, plan, status })
        expect(details.status === null, `${plan} ${status}`).toBe(
          status === "none"
        )
      }
    }
  })

  it("renews an active subscription, and ends a cancelled one still paid for", () => {
    expect(billingDetails(proBilling).period).toEqual({
      label: "Renews on",
      iso: proBilling.current_period_end,
    })
    expect(billingDetails(cancellingBilling).period).toEqual({
      label: "Ends on",
      iso: cancellingBilling.current_period_end,
    })
    expect(billingDetails(endedBilling).period).toBeNull()
  })

  it("tells a failed renewal inside the grace period from a subscription on hold", () => {
    expect(billingDetails(failedRenewalBilling)).toMatchObject({
      status: { label: "Payment failed", tone: "warning" },
      note: "A renewal payment failed. Update your payment method to keep Pro.",
    })
    expect(
      billingDetails({ ...failedRenewalBilling, plan: "free" })
    ).toMatchObject({
      status: { label: "On hold", tone: "destructive" },
      note: "Your subscription is on hold. Update your payment method to get Pro back.",
    })
  })
})

const ADA = "ws_01j9xk3m4np6q7r8s9t0v1w2x3"
const GRACE = "ws_01j9xk3m4np6q7r8s9t0v1w2x4"

describe("checkoutReturnFor", () => {
  it("reads a return from checkout as this Workspace's or another's", () => {
    expect(checkoutReturnFor({ checkout: "done", workspace: ADA }, ADA)).toBe(
      "this"
    )
    expect(checkoutReturnFor({ checkout: "done", workspace: GRACE }, ADA)).toBe(
      "other"
    )
  })

  it("reads no return without both, or with either repeated", () => {
    expect(checkoutReturnFor({}, ADA)).toBeNull()
    expect(checkoutReturnFor({ workspace: ADA }, ADA)).toBeNull()
    expect(checkoutReturnFor({ checkout: "done" }, ADA)).toBeNull()
    expect(
      checkoutReturnFor({ checkout: "cancelled", workspace: ADA }, ADA)
    ).toBeNull()
    expect(
      checkoutReturnFor({ checkout: "done", workspace: [ADA, GRACE] }, ADA)
    ).toBeNull()
    expect(
      checkoutReturnFor({ checkout: ["done", "done"], workspace: ADA }, ADA)
    ).toBeNull()
  })
})

describe("awaitsCheckout", () => {
  it("waits only on this Workspace's return, on Free, with billing set up", () => {
    expect(awaitsCheckout("this", freeBilling)).toBe(true)
    expect(awaitsCheckout("other", freeBilling)).toBe(false)
    expect(awaitsCheckout(null, freeBilling)).toBe(false)
    // Already on Pro when the page arrived: a reload of the return link.
    expect(awaitsCheckout("this", proBilling)).toBe(false)
    expect(awaitsCheckout("this", unconfiguredBilling)).toBe(false)
  })
})

describe("checkoutOutcome", () => {
  it("waits while the plan is Free and the subscription may still be paid", () => {
    expect(checkoutOutcome(freeBilling, freeBilling)).toBe("waiting")
    expect(
      checkoutOutcome(freeBilling, { ...freeBilling, status: "pending" })
    ).toBe("waiting")
  })

  it("is upgraded once the plan leaves Free", () => {
    expect(checkoutOutcome(freeBilling, proBilling)).toBe("upgraded")
  })

  it("has failed once the subscription reaches a state that can no longer charge", () => {
    for (const status of OVER) {
      expect(
        checkoutOutcome(freeBilling, { ...freeBilling, status }),
        status
      ).toBe("failed")
      expect(
        checkoutOutcome(
          { ...freeBilling, status: "pending" },
          { ...freeBilling, status }
        ),
        `pending then ${status}`
      ).toBe("failed")
    }
  })

  it("keeps waiting on a state the page arrived with, which says nothing of this checkout", () => {
    for (const status of OVER) {
      const before = { ...freeBilling, status }
      expect(checkoutOutcome(before, before), status).toBe("waiting")
    }
  })
})
