import { describe, expect, it } from "vitest"

import { invitationFixtures, memberFixtures, ownerFixture } from "./fixtures"
import { openInvitations, seatCounter, seatsUsed } from "./seats"

describe("seatsUsed", () => {
  it("counts every Member and each pending invitation, and nothing else", () => {
    // Two Members; of the four invitations only one is pending.
    expect(seatsUsed(memberFixtures, invitationFixtures)).toBe(3)
    expect(seatsUsed([ownerFixture], [])).toBe(1)
  })
})

describe("openInvitations", () => {
  it("lists a pending invitation and an expired one that can be resent", () => {
    expect(openInvitations(invitationFixtures).map((i) => i.state)).toEqual([
      "pending",
      "expired",
    ])
  })
})

describe("seatCounter", () => {
  it("reads as the dialog shows it, and is absent when seats are unlimited", () => {
    expect(seatCounter(3, 3)).toBe("3 of 3 seats used")
    expect(seatCounter(1, 1)).toBe("1 of 1 seat used")
    expect(seatCounter(12, null)).toBeNull()
  })
})
