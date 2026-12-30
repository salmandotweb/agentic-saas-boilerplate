import { EMPTY_VALUE, formatDecimal } from "@acme/ui/lib/format"
import { describe, expect, it } from "vitest"

/**
 * `formatDecimal` lives in `packages/ui/src/lib/format.ts`, which has no test
 * runner of its own, so its spec sits here beside `format-cents.test.ts`
 * (move both the day the design system gets Vitest). It is the gallery's
 * contrast ratio, and the reason nothing in the repository calls `toFixed`
 * (scope 10, Identifiers, formatters and shared enumerations).
 */

describe("formatDecimal", () => {
  it("keeps two places by default, rounding the last", () => {
    expect(formatDecimal(4.5236)).toBe("4.52")
    expect(formatDecimal(4.5)).toBe("4.50")
    expect(formatDecimal(21)).toBe("21.00")
  })

  it("takes the number of places it is given", () => {
    expect(formatDecimal(3.14159, { fractionDigits: 1 })).toBe("3.1")
    expect(formatDecimal(3.14159, { fractionDigits: 0 })).toBe("3")
  })

  it("renders a missing figure as a dash, never as NaN", () => {
    expect(formatDecimal(Number.NaN)).toBe(EMPTY_VALUE)
    expect(formatDecimal(Number.NEGATIVE_INFINITY)).toBe(EMPTY_VALUE)
  })
})
