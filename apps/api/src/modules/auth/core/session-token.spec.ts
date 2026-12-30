import { authConfig } from "../auth.config.js"
import {
  generateSessionSecret,
  hashSecret,
  isExpired,
  nextExpiry,
  secretMatches,
  shouldRenew,
  shouldTouch,
} from "./session-token.js"

const NOW = new Date("2026-03-01T12:00:00.000Z")
const DAY = 86_400_000

describe("generateSessionSecret", () => {
  it("returns a secret and its digest, never the same twice", () => {
    const a = generateSessionSecret()
    const b = generateSessionSecret()

    expect(a.secret).not.toBe(b.secret)
    expect(a.hash).toBe(hashSecret(a.secret))
    expect(a.hash).toHaveLength(64)
  })

  it("never puts the stored value in the cookie", () => {
    const { secret, hash } = generateSessionSecret()
    expect(secret).not.toBe(hash)
    expect(hash).not.toContain(secret)
  })
})

describe("secretMatches", () => {
  it("accepts the secret it was made from", () => {
    const { secret, hash } = generateSessionSecret()
    expect(secretMatches(hash, secret)).toBe(true)
  })

  it("rejects anything else", () => {
    const { hash } = generateSessionSecret()
    expect(secretMatches(hash, "not-the-secret")).toBe(false)
    expect(secretMatches(hash, "")).toBe(false)
  })

  it("rejects a malformed stored digest without throwing", () => {
    expect(secretMatches("too-short", "anything")).toBe(false)
  })
})

describe("the sliding window", () => {
  it("touches once the interval has passed", () => {
    const interval = authConfig.sessionTouchIntervalMinutes * 60_000
    expect(shouldTouch(new Date(NOW.getTime() - interval - 1), NOW)).toBe(true)
    expect(shouldTouch(new Date(NOW.getTime() - interval + 1), NOW)).toBe(false)
  })

  it("renews only once the session is older than the renew threshold", () => {
    const fresh = nextExpiry(NOW)
    expect(shouldRenew(fresh, NOW)).toBe(false)

    const aged = new Date(
      NOW.getTime() +
        authConfig.sessionTtlDays * DAY -
        (authConfig.sessionRenewAfterDays * DAY + 1000)
    )
    expect(shouldRenew(aged, NOW)).toBe(true)
  })

  it("expires on or after the expiry instant", () => {
    expect(isExpired(NOW, NOW)).toBe(true)
    expect(isExpired(new Date(NOW.getTime() - 1), NOW)).toBe(true)
    expect(isExpired(new Date(NOW.getTime() + 1), NOW)).toBe(false)
  })
})
