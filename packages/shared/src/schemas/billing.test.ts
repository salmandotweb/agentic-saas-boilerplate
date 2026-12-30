import { describe, expect, it } from "vitest"

import { BILLING_STATUS } from "../constants/enums.js"
import {
  billingRedirectSchema,
  billingSchema,
  createCheckoutSchema,
} from "./billing.js"

const BILLING = {
  plan: "pro",
  status: "active",
  interval: "month",
  current_period_end: "2026-10-21T10:00:00.000Z",
  has_customer: true,
  configured: true,
} as const

describe("billingSchema (scope 06)", () => {
  it("reads a paid Workspace, and a free one no provider has heard of", () => {
    expect(billingSchema.parse(BILLING)).toEqual(BILLING)
    expect(
      billingSchema.parse({
        plan: "free",
        status: "none",
        interval: null,
        current_period_end: null,
        has_customer: false,
        configured: false,
      }).status
    ).toBe("none")
  })

  it("reads every status the provider reports", () => {
    for (const status of BILLING_STATUS) {
      expect(
        billingSchema.safeParse({ ...BILLING, status }).success,
        status
      ).toBe(true)
    }
  })
})

describe("createCheckoutSchema", () => {
  it("sells Pro, monthly or yearly, and nothing else", () => {
    expect(
      createCheckoutSchema.parse({ plan: "pro", interval: "year" })
    ).toEqual({ plan: "pro", interval: "year" })
    for (const body of [
      { plan: "enterprise", interval: "month" },
      { plan: "free", interval: "month" },
      { plan: "pro", interval: "week" },
      { plan: "pro" },
    ]) {
      expect(
        createCheckoutSchema.safeParse(body).success,
        JSON.stringify(body)
      ).toBe(false)
    }
  })
})

describe("billingRedirectSchema", () => {
  it("is a URL to send the owner to", () => {
    expect(
      billingRedirectSchema.parse({ url: "https://checkout.example/s/1" }).url
    ).toBe("https://checkout.example/s/1")
    expect(
      billingRedirectSchema.safeParse({ url: "javascript:1" }).success
    ).toBe(false)
  })
})
