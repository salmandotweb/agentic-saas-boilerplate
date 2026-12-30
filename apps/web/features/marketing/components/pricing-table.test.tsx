import type { Feature, Plan } from "@acme/shared"
import { render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { planCopy, pricingPage } from "../content"
import { PRICING_PLANS } from "../plans"
import { PricingTable } from "./pricing-table"

/**
 * The table's facts are the shared plan tables', never copy of its own
 * (scope 09). So the tables are swapped here for values no plan has: a card
 * that still shows the real ones, or any figure it did not read, restated
 * it by hand.
 */
const tables = vi.hoisted(() => ({
  PLAN_LIMITS: {
    free: { seats: 7, projects: 1 },
    pro: { seats: 2500, projects: null },
    enterprise: { seats: null, projects: null },
  },
  PLAN_FEATURES: {
    free: ["service_tokens"],
    pro: ["audit_log"],
    enterprise: ["audit_log", "service_tokens"],
  } as Record<Plan, readonly Feature[]>,
}))

vi.mock("@acme/shared/constants/plans", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@acme/shared/constants/plans")>()),
  ...tables,
  hasFeature: (plan: Plan, feature: Feature) =>
    tables.PLAN_FEATURES[plan].includes(feature),
}))

function card(name: string) {
  return screen.getByRole("article", { name })
}

/** Each line of a card: its text, and whether it is marked included. */
function linesOf(name: string) {
  return within(card(name))
    .getAllByRole("listitem")
    .map((item) => [item.textContent, item.dataset.included])
}

describe("PricingTable", () => {
  it("draws every limit and feature from the shared plan tables", () => {
    render(<PricingTable plans={PRICING_PLANS} />)

    expect(linesOf("Free")).toEqual([
      ["7 seats", "true"],
      ["1 active project", "true"],
      ["Audit log (not included)", "false"],
      ["Service tokens", "true"],
    ])
    expect(linesOf("Pro")).toEqual([
      ["2,500 seats", "true"],
      ["Unlimited projects", "true"],
      ["Audit log", "true"],
      ["Service tokens (not included)", "false"],
    ])
    expect(linesOf("Enterprise")).toEqual([
      ["Unlimited seats", "true"],
      ["Unlimited projects", "true"],
      ["Audit log", "true"],
      ["Service tokens", "true"],
    ])
  })

  it("shows every plan in upgrade order with its display copy", () => {
    render(<PricingTable plans={PRICING_PLANS} />)

    const names = screen
      .getAllByRole("article")
      .map((article) => within(article).getByRole("heading").textContent)
    expect(names).toEqual(["Free", "Pro", "Enterprise"])
    for (const plan of PRICING_PLANS) {
      const copy = planCopy[plan.id]
      const article = card(copy.name)
      expect(within(article).getByText(copy.price)).toBeInTheDocument()
      expect(within(article).getByText(copy.cadence)).toBeInTheDocument()
      expect(within(article).getByText(copy.summary)).toBeInTheDocument()
      expect(
        within(article).getByRole("button", { name: copy.cta.label })
      ).toHaveAttribute("href", copy.cta.href)
    }
  })

  it("says what Pro's price is per, and what a year costs", () => {
    render(<PricingTable plans={PRICING_PLANS} />)

    const pro = card("Pro")
    expect(within(pro).getByText("$29")).toBeInTheDocument()
    expect(
      within(pro).getByText("per workspace, per month")
    ).toBeInTheDocument()
    expect(within(pro).getByText("or $290 per year")).toBeInTheDocument()
    // The plans with one price say no other.
    expect(within(card("Free")).queryByText(/per year/)).toBeNull()
    expect(within(card("Enterprise")).queryByText(/per year/)).toBeNull()
  })

  it("features one plan, whose button is the table's only highlight", () => {
    const { container } = render(<PricingTable plans={PRICING_PLANS} />)

    const featured = PRICING_PLANS.filter((plan) => plan.featured)
    expect(featured).toHaveLength(1)
    expect(screen.getAllByText(pricingPage.featuredBadge)).toHaveLength(1)
    const highlighted = container.querySelectorAll('[data-variant="highlight"]')
    expect(highlighted).toHaveLength(1)
    expect(card(featured[0]!.name)).toContainElement(
      highlighted[0] as HTMLElement
    )
  })
})
