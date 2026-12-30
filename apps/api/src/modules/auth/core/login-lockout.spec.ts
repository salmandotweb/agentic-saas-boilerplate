import { authConfig } from "../auth.config.js"
import {
  lockoutDetail,
  lockoutRetryAfter,
  loginWindowStart,
  mayAttemptSignIn,
} from "./login-lockout.js"

const NOW = new Date("2026-09-23T12:00:00.000Z")
const { limit, windowMinutes } = authConfig.loginAttempts

/** `count` failures, one a minute, the newest a minute before `NOW`. */
function failures(count: number): Date[] {
  return Array.from(
    { length: count },
    (_, index) => new Date(NOW.getTime() - (count - index) * 60_000)
  )
}

describe("the sign-in lockout", () => {
  it("keeps the thresholds in auth.config.ts: 10 in 15 minutes", () => {
    expect(authConfig.loginAttempts).toEqual({ limit: 10, windowMinutes: 15 })
  })

  it("starts the window fifteen minutes before now", () => {
    expect(loginWindowStart(NOW).toISOString()).toBe("2026-09-23T11:45:00.000Z")
  })

  it("allows a check while fewer than the limit are held, and refuses the next", () => {
    expect(mayAttemptSignIn([])).toBe(true)
    expect(mayAttemptSignIn(failures(limit - 1))).toBe(true)
    expect(mayAttemptSignIn(failures(limit))).toBe(false)
    expect(mayAttemptSignIn(failures(limit + 3))).toBe(false)
  })

  it("waits until the oldest failure leaves the window", () => {
    // Ten failures, the oldest ten minutes ago: it leaves in five.
    expect(lockoutRetryAfter(failures(limit), NOW)).toBe(
      (windowMinutes - limit) * 60
    )
  })

  it("waits for as many to leave as bring the address under the limit", () => {
    // Twelve held (the limit was lowered, say): the third oldest must leave.
    const held = failures(limit + 2)
    const third = held[2]!
    expect(lockoutRetryAfter(held, NOW)).toBe(
      Math.ceil(
        (third.getTime() + windowMinutes * 60_000 - NOW.getTime()) / 1000
      )
    )
  })

  it("never asks for less than a second", () => {
    const edge = [new Date(NOW.getTime() - windowMinutes * 60_000 + 1)]
    expect(lockoutRetryAfter(edge, NOW)).toBe(1)
    expect(lockoutRetryAfter([], NOW)).toBe(1)
  })

  it("says the wait in minutes, the same for any address", () => {
    expect(lockoutDetail(300)).toBe(
      "Too many failed sign-ins for this address. Try again in 5 minutes."
    )
    expect(lockoutDetail(12)).toBe(
      "Too many failed sign-ins for this address. Try again in 1 minute."
    )
  })
})
