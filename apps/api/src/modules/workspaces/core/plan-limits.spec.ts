import { PLAN_LIMITS } from "@acme/shared/constants/plans"

import { limitOf, planLimitDetail, planOf, upgradeFor } from "./plan-limits.js"

describe("planOf", () => {
  it("reads every PLAN value as itself", () => {
    expect(planOf("free")).toBe("free")
    expect(planOf("pro")).toBe("pro")
    expect(planOf("enterprise")).toBe("enterprise")
  })

  it("reads anything else as free, so a fault never grants more", () => {
    expect(planOf("Pro")).toBe("free")
    expect(planOf("platinum")).toBe("free")
    expect(planOf("")).toBe("free")
  })
})

describe("limitOf", () => {
  it("is PLAN_LIMITS' value, null for unlimited", () => {
    expect(limitOf("free", "seats")).toBe(3)
    expect(limitOf("free", "projects")).toBe(3)
    expect(limitOf("pro", "seats")).toBeNull()
    expect(limitOf("enterprise", "projects")).toBeNull()
  })
})

describe("upgradeFor", () => {
  it("names Pro for Free's seats and projects", () => {
    expect(upgradeFor("free", "seats", 3)).toBe("pro")
    expect(upgradeFor("free", "projects", 3)).toBe("pro")
  })

  it("names the first plan with room, not merely a higher one", () => {
    // Every plan above Free is unlimited today, so Pro is given a ceiling
    // for this case alone: a plan already full at `current` is passed over.
    const { seats } = PLAN_LIMITS.pro
    PLAN_LIMITS.pro.seats = 10
    try {
      expect(upgradeFor("free", "seats", 3)).toBe("pro")
      expect(upgradeFor("free", "seats", 10)).toBe("enterprise")
      expect(upgradeFor("pro", "seats", 10)).toBe("enterprise")
    } finally {
      PLAN_LIMITS.pro.seats = seats
    }
  })

  it("is null on the top plan", () => {
    expect(upgradeFor("enterprise", "seats", 3)).toBeNull()
  })
})

describe("planLimitDetail", () => {
  it("states the limit, the count and the plan that lifts it", () => {
    expect(planLimitDetail("free", "seats", 3, 3, "pro")).toBe(
      "The Free plan includes 3 seats (members plus open invitations), and this workspace has 3. Upgrade to Pro for more."
    )
  })

  it("offers no upgrade when none lifts it", () => {
    expect(planLimitDetail("free", "projects", 3, 3, null)).toBe(
      "The Free plan includes 3 active projects, and this workspace has 3."
    )
  })

  // scope 07: a monthly allowance is used, not held, and the month resets it.
  it("states a monthly allowance as what this month has used", () => {
    expect(planLimitDetail("free", "generationsPerMonth", 50, 50, "pro")).toBe(
      "The Free plan includes 50 AI generations a month, and this workspace has used 50 this month. Upgrade to Pro for more."
    )
  })

  // scope 11: chat's allowance is a monthly one too, counted in replies.
  it("states the month's chat messages the same way", () => {
    expect(
      planLimitDetail("free", "chatMessagesPerMonth", 100, 100, "pro")
    ).toBe(
      "The Free plan includes 100 chat messages a month, and this workspace has used 100 this month. Upgrade to Pro for more."
    )
    expect(
      planLimitDetail("pro", "chatMessagesPerMonth", 5000, 5000, null)
    ).toBe(
      "The Pro plan includes 5000 chat messages a month, and this workspace has used 5000 this month."
    )
  })
})

describe("the monthly chat message limit", () => {
  it("is PLAN_LIMITS' value, raised by Pro and unlimited on Enterprise", () => {
    expect(limitOf("free", "chatMessagesPerMonth")).toBe(
      PLAN_LIMITS.free.chatMessagesPerMonth
    )
    expect(limitOf("pro", "chatMessagesPerMonth")).toBe(
      PLAN_LIMITS.pro.chatMessagesPerMonth
    )
    expect(limitOf("enterprise", "chatMessagesPerMonth")).toBeNull()
    expect(
      upgradeFor(
        "free",
        "chatMessagesPerMonth",
        limitOf("free", "chatMessagesPerMonth")!
      )
    ).toBe("pro")
  })
})

describe("the monthly AI generation limit", () => {
  it("is PLAN_LIMITS' value, lifted by Pro and unlimited on Enterprise", () => {
    expect(limitOf("free", "generationsPerMonth")).toBe(
      PLAN_LIMITS.free.generationsPerMonth
    )
    expect(limitOf("enterprise", "generationsPerMonth")).toBeNull()
    expect(
      upgradeFor(
        "free",
        "generationsPerMonth",
        limitOf("free", "generationsPerMonth")!
      )
    ).toBe("pro")
  })
})
