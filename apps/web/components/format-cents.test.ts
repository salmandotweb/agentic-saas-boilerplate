import { EMPTY_VALUE, formatCents, formatCurrency } from "@acme/ui/lib/format"
import { describe, expect, it } from "vitest"

/**
 * `formatCents` lives in `packages/ui/src/lib/format.ts`, but that package has
 * no test runner of its own, and the web app is its only consumer — so the
 * spec lives here, beside the other formatting specs. Move it to
 * `packages/ui/src/lib/format.test.ts` the day the design system gets Vitest.
 *
 * What it has to prove is the unit, not the digits: money in the domain is an
 * integer count of cents, and the pair `formatCents` / `formatCurrency` is the
 * only place that fact turns into dollars on screen.
 */

describe("formatCents", () => {
  it("reads its argument as cents, not dollars", () => {
    // The whole point of the helper: the same 84 means two different sums.
    expect(formatCents(84)).toBe("$0.84")
    expect(formatCurrency(84)).toBe("$84.00")
  })

  it("renders ordinary sums to the cent", () => {
    expect(formatCents(84)).toBe("$0.84")
    expect(formatCents(612)).toBe("$6.12")
    expect(formatCents(340)).toBe("$3.40")
    expect(formatCents(51)).toBe("$0.51")
    expect(formatCents(477)).toBe("$4.77")
  })

  it("keeps the cents column for round sums", () => {
    expect(formatCents(0)).toBe("$0.00")
    expect(formatCents(100)).toBe("$1.00")
    expect(formatCents(250_000)).toBe("$2,500.00")
  })

  it("takes the headline treatment for a spend total", () => {
    expect(formatCents(250_000, { compact: true })).toBe("$2.5K")
  })

  it("renders a missing figure as a dash, never as $NaN", () => {
    expect(formatCents(Number.NaN)).toBe(EMPTY_VALUE)
    expect(formatCents(Number.POSITIVE_INFINITY)).toBe(EMPTY_VALUE)
  })
})
