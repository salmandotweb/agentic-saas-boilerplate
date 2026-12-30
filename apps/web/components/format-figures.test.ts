import {
  EMPTY_VALUE,
  formatCount,
  formatDuration,
  formatPercent,
  formatTokens,
} from "@acme/ui/lib/format"
import { describe, expect, it } from "vitest"

/**
 * Scope 10 § Localisation and formatting, example for example: durations,
 * token counts, percentages and whole counts as every screen shows them.
 * These live in `packages/ui/src/lib/format.ts`, which has no test runner of
 * its own, so their spec sits here beside `format-cents.test.ts` and
 * `format-decimal.test.ts` (move all three the day the design system gets
 * Vitest).
 */

describe("formatDuration", () => {
  it("shows the two largest non-zero units, with no zero padding", () => {
    expect(formatDuration(820)).toBe("820ms")
    expect(formatDuration(4_000)).toBe("4s")
    expect(formatDuration(90_000)).toBe("1m 30s")
    expect(formatDuration(9_900_000)).toBe("2h 45m")
  })

  it("drops a zero trailing unit, and can keep to one", () => {
    expect(formatDuration(7_200_000)).toBe("2h")
    expect(formatDuration(9_900_000, { unitCount: 1 })).toBe("2h")
    expect(formatDuration(0)).toBe("0ms")
  })

  it("renders a missing duration as a dash, never as NaN", () => {
    expect(formatDuration(Number.NaN)).toBe(EMPTY_VALUE)
  })
})

describe("formatTokens", () => {
  it("keeps a small count whole and compacts a large one", () => {
    expect(formatTokens(842)).toBe("842")
    expect(formatTokens(1_840)).toBe("1.84K")
    expect(formatTokens(1_240_000)).toBe("1.24M")
  })

  it("names the unit when asked, singular for one", () => {
    expect(formatTokens(1_240_000, { unit: true })).toBe("1.24M tokens")
    expect(formatTokens(1, { unit: true })).toBe("1 token")
  })

  it("renders a missing count as a dash, never as NaN", () => {
    expect(formatTokens(Number.POSITIVE_INFINITY)).toBe(EMPTY_VALUE)
  })
})

describe("formatPercent", () => {
  it("reads a ratio, to one decimal", () => {
    expect(formatPercent(0.186)).toBe("18.6%")
    expect(formatPercent(1)).toBe("100%")
  })

  it("signs a delta when asked", () => {
    expect(formatPercent(0.186, { signDisplay: "exceptZero" })).toBe("+18.6%")
  })

  it("renders a missing ratio as a dash, never as NaN%", () => {
    expect(formatPercent(Number.NaN)).toBe(EMPTY_VALUE)
  })
})

describe("formatCount", () => {
  it("groups a whole count in en-US, whatever the host's locale", () => {
    expect(formatCount(3)).toBe("3")
    expect(formatCount(2_000)).toBe("2,000")
    expect(formatCount(1_250_000)).toBe("1,250,000")
  })

  it("rounds a fraction, since it is a count", () => {
    expect(formatCount(2.6)).toBe("3")
  })

  it("renders a missing count as a dash, never as NaN", () => {
    expect(formatCount(Number.NaN)).toBe(EMPTY_VALUE)
  })
})
