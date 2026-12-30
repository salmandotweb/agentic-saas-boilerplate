import type { BillingInterval } from "@acme/shared/constants/enums"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import {
  cancellingBilling,
  endedBilling,
  failedRenewalBilling,
  freeBilling,
  proBilling,
  unconfiguredBilling,
} from "../fixtures"
import { BillingView } from "./billing-view"

/**
 * Settings → Billing (scope 06), each state the page draws from
 * `GET …/billing` and the owner's two hosted pages: the offer on Free, the
 * portal on Pro, a read-only page for everyone else, a deployment with no
 * billing, a checkout finishing and a failure.
 */

function renderView(
  overrides: Partial<Parameters<typeof BillingView>[0]> = {}
) {
  const props = {
    billing: freeBilling,
    canManage: true,
    status: "idle" as const,
    interval: "month" as BillingInterval,
    onIntervalChange: vi.fn(),
    onUpgrade: vi.fn(),
    onManage: vi.fn(),
    failure: null,
    ...overrides,
  }
  const view = render(<BillingView {...props} />)
  return { ...view, props }
}

function section(name: string): HTMLElement {
  return screen.getByRole("region", { name })
}

describe("BillingView — the owner on Free", () => {
  it("offers Pro, monthly or yearly, at the prices the site shows", () => {
    const { props } = renderView()
    const offer = section("Upgrade to Pro")
    expect(within(offer).getByRole("radio", { name: /Monthly/ })).toBeChecked()
    expect(within(offer).getByText("$29 per month")).toBeInTheDocument()
    expect(within(offer).getByText("$290 per year")).toBeInTheDocument()

    fireEvent.click(within(offer).getByRole("radio", { name: /Yearly/ }))
    expect(props.onIntervalChange).toHaveBeenCalledWith("year")

    fireEvent.click(
      within(offer).getByRole("button", { name: "Upgrade to Pro" })
    )
    expect(props.onUpgrade).toHaveBeenCalledOnce()
    // Nothing to manage yet: the provider has never heard of the Workspace.
    expect(screen.queryByRole("button", { name: "Manage billing" })).toBeNull()
    expect(screen.queryByText(/Invoices, payment method/)).toBeNull()
  })

  it("keeps the upgrade in ink, never the brand colour of the screen's one loud action", () => {
    renderView()
    const upgrade = screen.getByRole("button", { name: "Upgrade to Pro" })
    expect(upgrade.className).not.toMatch(/highlight/)
    expect(upgrade.className).toMatch(/bg-primary/)
  })

  it("shows the plan without a status before any subscription", () => {
    renderView()
    const plan = section("Plan")
    expect(within(plan).getByText("Free")).toBeInTheDocument()
    expect(within(plan).queryByText("Status")).toBeNull()
  })

  it("offers Pro again once a subscription has ended, beside its invoices", () => {
    renderView({ billing: endedBilling })
    expect(within(section("Plan")).getByText("Cancelled")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Upgrade to Pro" })).toBeEnabled()
    expect(screen.getByRole("button", { name: "Manage billing" })).toBeEnabled()
  })
})

describe("BillingView — the owner on Pro", () => {
  it("says it is active, how it is billed and when it renews, and opens the portal", () => {
    const { props } = renderView({ billing: proBilling })
    const plan = section("Plan")
    expect(within(plan).getByText("Pro")).toBeInTheDocument()
    expect(within(plan).getByText("Active")).toBeInTheDocument()
    expect(within(plan).getByText("Monthly")).toBeInTheDocument()
    expect(within(plan).getByText("Renews on")).toBeInTheDocument()
    expect(plan.querySelector("time")).toHaveAttribute(
      "datetime",
      proBilling.current_period_end
    )
    expect(screen.queryByRole("region", { name: "Upgrade to Pro" })).toBeNull()

    // What the button leads to, said beside it.
    expect(
      within(plan).getByText(
        "Invoices, payment method and cancelling are in Manage billing."
      )
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Manage billing" }))
    expect(props.onManage).toHaveBeenCalledOnce()
  })

  it("says when a cancelled Pro ends, and that it won't renew", () => {
    renderView({ billing: cancellingBilling })
    const plan = section("Plan")
    expect(within(plan).getByText("Ends on")).toBeInTheDocument()
    expect(within(plan).queryByText("Renews on")).toBeNull()
    expect(within(plan).getByText("Yearly")).toBeInTheDocument()
    expect(within(plan).getByText(/won't renew/)).toBeInTheDocument()
  })

  it("asks for a new payment method when a renewal failed, and keeps the portal one click away", () => {
    renderView({ billing: failedRenewalBilling })
    expect(
      within(section("Plan")).getByText("Payment failed")
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "A renewal payment failed. Update your payment method to keep Pro."
      )
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Manage billing" })).toBeEnabled()
  })
})

describe("BillingView — anyone but the owner", () => {
  it("reads the plan and offers neither page, saying who can change it", () => {
    for (const billing of [freeBilling, proBilling]) {
      const { unmount } = renderView({ billing, canManage: false })
      expect(screen.queryByRole("button")).toBeNull()
      expect(
        screen.getByText("Ask the owner to change the plan.")
      ).toBeInTheDocument()
      unmount()
    }
  })
})

describe("BillingView — the owner on Enterprise", () => {
  it("says the plan is set by contract, with the way to reach us", () => {
    renderView({ billing: { ...proBilling, plan: "enterprise" } })
    expect(section("Plan")).toHaveTextContent(
      "Enterprise is set by contract. Contact us to change it."
    )
    expect(screen.getByRole("link", { name: "Contact us" })).toHaveAttribute(
      "href",
      "mailto:support@acme.test"
    )
  })
})

describe("BillingView — a product with no checkout yet", () => {
  it("tells the owner upgrades aren't available, with the way to reach us", () => {
    renderView({ billing: unconfiguredBilling })
    expect(screen.getByRole("status")).toHaveTextContent(
      "Upgrades aren't available yet. Contact us to change your plan."
    )
    expect(screen.getByRole("link", { name: "Contact us" })).toHaveAttribute(
      "href",
      "mailto:support@acme.test"
    )
    // Nothing to buy or manage, and no word about how the product is set up.
    expect(screen.queryByRole("button")).toBeNull()
    expect(screen.queryByText(/deployment|set up/)).toBeNull()
  })

  it("tells anyone else the same, and whom to ask", () => {
    renderView({ billing: unconfiguredBilling, canManage: false })
    expect(screen.getByRole("status")).toHaveTextContent(
      "Upgrades aren't available yet. Ask the owner to change the plan."
    )
    expect(screen.queryByRole("link")).toBeNull()
    expect(screen.queryByRole("button")).toBeNull()
  })
})

describe("BillingView — back from checkout", () => {
  it("says the upgrade is finishing, busy, with nothing more to buy", () => {
    const { container } = renderView({ status: "finishing" })
    expect(section("Finishing your upgrade…")).toBeInTheDocument()
    expect(container.firstElementChild).toHaveAttribute("aria-busy", "true")
    expect(screen.queryByRole("button", { name: "Upgrade to Pro" })).toBeNull()
  })

  it("says the payment is taking a while once the page stops waiting, and offers no second checkout", () => {
    const { container } = renderView({ status: "delayed" })
    expect(
      screen.getByText(
        "Your payment isn't confirmed yet. This page checks again when you come back to it."
      )
    ).toHaveAttribute("role", "status")
    expect(container.firstElementChild).toHaveAttribute("aria-busy", "false")
    // The first payment may still land: a second would bill twice.
    expect(screen.queryByRole("region", { name: "Upgrade to Pro" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Upgrade to Pro" })).toBeNull()
  })

  it("says a checkout for another workspace was that one's, and offers this one's plan as usual", () => {
    renderView({ status: "elsewhere" })
    expect(
      screen.getByText(
        "That checkout was for another workspace. Switch to it to see its plan."
      )
    ).toHaveAttribute("role", "status")
    expect(
      screen.queryByRole("region", { name: "Finishing your upgrade…" })
    ).toBeNull()
    expect(screen.getByRole("button", { name: "Upgrade to Pro" })).toBeEnabled()
  })
})

describe("BillingView — leaving for a hosted page, and failing to", () => {
  it("holds both actions while a link is on its way", () => {
    renderView({ billing: endedBilling, status: "checkout" })
    expect(
      screen.getByRole("button", { name: "Opening checkout…" })
    ).toBeDisabled()
    expect(
      screen.getByRole("button", { name: "Manage billing" })
    ).toBeDisabled()

    renderView({ billing: proBilling, status: "portal" })
    expect(
      screen.getByRole("button", { name: "Opening billing…" })
    ).toBeDisabled()
  })

  it("announces the API's sentence when a hosted page did not open", () => {
    renderView({
      failure:
        "The payment provider could not start a checkout. Try again in a minute.",
    })
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The payment provider could not start a checkout. Try again in a minute."
    )
    expect(screen.getByRole("button", { name: "Upgrade to Pro" })).toBeEnabled()
  })
})
