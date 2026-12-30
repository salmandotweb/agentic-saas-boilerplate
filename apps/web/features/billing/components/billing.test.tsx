import type { Billing as BillingState } from "@acme/shared/schemas"
import { focusManager, QueryClientProvider } from "@tanstack/react-query"
import { act, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { makeQueryClient } from "@/lib/query-client"

import { billingConfig } from "../billing-state"
import { freeBilling, proBilling } from "../fixtures"

/**
 * Settings → Billing back from a checkout (scope 06; ADR-011): the page
 * waits for the provider's webhook, never for the redirect — asking again
 * in a hidden tab too, once more at the end of its minute and whenever the
 * owner comes back to the tab, offering no second checkout meanwhile — ends
 * the wait when the payment fails as well as when it lands, and waits for
 * nothing on a return from another Workspace's checkout. `GET …/billing` is
 * stubbed at `features/billing/read.ts`.
 */

const router = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}))
const toaster = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
const reads = vi.hoisted(() => ({ readBilling: vi.fn() }))

vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("sonner", () => ({ toast: toaster }))
vi.mock("../read", () => reads)

const { Billing } = await import("./billing")

const ADA = "ws_01j9xk3m4np6q7r8s9t0v1w2x3"

/** Long enough for an answer already in hand to reach the screen. */
const ANSWER_MS = 10

function renderBilling(returned: "this" | "other" | null) {
  return render(
    <QueryClientProvider client={makeQueryClient()}>
      <Billing
        workspaceId={ADA}
        initial={freeBilling}
        canManage
        returned={returned}
      />
    </QueryClientProvider>
  )
}

/** What the API answers from now on. */
function answering(billing: BillingState) {
  reads.readBilling.mockResolvedValue(billing)
}

async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

/** The tab hidden, then shown again, as the owner leaves it and returns. */
async function leaveAndReturn() {
  await act(async () => {
    focusManager.setFocused(false)
  })
  await act(async () => {
    focusManager.setFocused(true)
    await vi.advanceTimersByTimeAsync(ANSWER_MS)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  router.replace.mockReset()
  router.refresh.mockReset()
  toaster.success.mockReset()
  reads.readBilling.mockReset()
  answering(freeBilling)
})

afterEach(() => {
  focusManager.setFocused(undefined)
  vi.useRealTimers()
})

describe("Billing — back from this workspace's checkout", () => {
  it("keeps asking while the tab is hidden, then asks once more and offers no second checkout", async () => {
    renderBilling("this")
    expect(
      screen.getByRole("region", { name: "Finishing your upgrade…" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Upgrade to Pro" })).toBeNull()

    // The owner switches tabs: the page still asks, every two seconds.
    await act(async () => {
      focusManager.setFocused(false)
    })
    await wait(billingConfig.pollMs * 3)
    expect(reads.readBilling).toHaveBeenCalledTimes(3)

    // A minute on, still Free: one last look, then it says so.
    await wait(billingConfig.pollForMs)
    const asked = reads.readBilling.mock.calls.length
    expect(asked).toBeGreaterThan(3)
    expect(
      screen.getByText(
        "Your payment isn't confirmed yet. This page checks again when you come back to it."
      )
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Upgrade to Pro" })).toBeNull()

    // It stops asking on a timer…
    await wait(billingConfig.pollMs * 5)
    expect(reads.readBilling).toHaveBeenCalledTimes(asked)

    // …and asks again when the owner comes back, which is when Pro lands.
    answering(proBilling)
    await leaveAndReturn()
    expect(reads.readBilling).toHaveBeenCalledTimes(asked + 1)
    expect(toaster.success).toHaveBeenCalledWith("This workspace is on Pro.")
    expect(router.replace).toHaveBeenCalledWith("/settings/billing")
    expect(router.refresh).toHaveBeenCalled()
  })

  it("ends the wait when the payment fails, and offers Pro again", async () => {
    renderBilling("this")
    answering({ ...freeBilling, status: "failed", has_customer: true })
    await wait(billingConfig.pollMs)
    expect(reads.readBilling).toHaveBeenCalledTimes(1)
    // The answer lands on the next turn.
    await wait(ANSWER_MS)

    expect(
      screen.queryByRole("region", { name: "Finishing your upgrade…" })
    ).toBeNull()
    expect(screen.getByText("Payment failed")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Upgrade to Pro" })).toBeEnabled()
    // The return leaves the URL, so a reload does not wait again.
    expect(router.replace).toHaveBeenCalledWith("/settings/billing")
    expect(router.refresh).not.toHaveBeenCalled()
    expect(toaster.success).not.toHaveBeenCalled()

    const asked = reads.readBilling.mock.calls.length
    await wait(billingConfig.pollMs * 5)
    expect(reads.readBilling).toHaveBeenCalledTimes(asked)
  })
})

describe("Billing — back from another workspace's checkout", () => {
  it("says so, waits for nothing, and offers this workspace's plan as usual", async () => {
    renderBilling("other")
    expect(
      screen.getByText(
        "That checkout was for another workspace. Switch to it to see its plan."
      )
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Upgrade to Pro" })).toBeEnabled()

    await wait(billingConfig.pollMs * 5)
    await leaveAndReturn()
    expect(reads.readBilling).not.toHaveBeenCalled()
  })
})
