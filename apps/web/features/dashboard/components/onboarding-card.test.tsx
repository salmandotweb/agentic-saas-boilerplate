import type { OnboardingStep } from "@acme/shared/constants"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { sessionFixture } from "@/features/auth/fixtures"

/**
 * Scope 08's onboarding card closing: the write that completes the last open
 * step — a rename here, closing the invite dialog after a send, creating a
 * project — says so in one toast, since the refresh that follows takes the
 * card away. A write that leaves a step open ticks its step in place and
 * says nothing more; "Dismiss" hides the card without a word. The API is
 * mocked at `lib/api`.
 */

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }))
const apiData = vi.hoisted(() => vi.fn())
const apiPage = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  apiData,
  apiPage,
}))
vi.mock("sonner", () => ({ toast }))

const { finishesSetup, OnboardingCard, SETUP_COMPLETE } =
  await import("./onboarding-card")

const [home] = sessionFixture.workspaces
const workspace = {
  id: home!.id,
  name: "Ada's workspace",
  role: "owner" as const,
  seats: null,
  projects: null,
}

type Steps = Record<OnboardingStep, boolean>

const NOTHING_DONE: Steps = {
  name_workspace: false,
  invite_teammate: false,
  create_project: false,
}

function renderCard(steps: Steps) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <OnboardingCard workspace={workspace} steps={steps} seatsUsed={1} />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  router.refresh.mockReset()
  router.push.mockReset()
  apiData.mockReset()
  apiData.mockResolvedValue({})
  apiPage.mockReset()
  apiPage.mockResolvedValue({ data: [], next_cursor: null, has_more: false })
  toast.success.mockReset()
})

describe("OnboardingCard", () => {
  it("says the workspace is set up when the rename closes the last step", async () => {
    renderCard({ ...NOTHING_DONE, invite_teammate: true, create_project: true })

    fireEvent.click(screen.getByRole("button", { name: "Rename" }))
    fireEvent.change(screen.getByLabelText("Workspace name"), {
      target: { value: "Analytical Engines" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledExactlyOnceWith(SETUP_COMPLETE)
    )
    expect(apiData).toHaveBeenCalledWith(`/workspaces/${workspace.id}`, {
      method: "PATCH",
      body: { name: "Analytical Engines" },
    })
  })

  it("says the workspace is set up when the first project closes the last step", async () => {
    const created = {
      id: "proj_01j9xk3m4np6q7r8s9t0v1w2x3",
      workspace_id: workspace.id,
      name: "Billing",
    }
    apiData.mockResolvedValue(created)
    renderCard({ ...NOTHING_DONE, name_workspace: true, invite_teammate: true })

    fireEvent.click(screen.getByRole("button", { name: "New project" }))
    const dialog = await screen.findByRole("dialog", { name: "New project" })
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Billing" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Create project" }))

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledExactlyOnceWith(SETUP_COMPLETE)
    )
    expect(dialog).toBeInTheDocument()
    expect(router.push).toHaveBeenCalledWith(`/projects/${created.id}`)
  })

  it("hides the card on Dismiss, saying nothing", async () => {
    renderCard({ ...NOTHING_DONE, name_workspace: true, invite_teammate: true })

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))

    await waitFor(() => expect(router.refresh).toHaveBeenCalled())
    expect(apiData).toHaveBeenCalledWith("/auth/me/preferences", {
      method: "PATCH",
      body: { onboarding_dismissed_at: expect.any(String) },
    })
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("says why Dismiss did not save, and nothing else", async () => {
    apiData.mockRejectedValue(new Error("offline"))
    renderCard(NOTHING_DONE)

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))

    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument())
    expect(toast.success).not.toHaveBeenCalled()
  })
})

describe("finishesSetup", () => {
  it("holds only for the one step still open", () => {
    const lastOpen = {
      ...NOTHING_DONE,
      name_workspace: true,
      create_project: true,
    }
    expect(finishesSetup(lastOpen, "invite_teammate")).toBe(true)
    expect(finishesSetup(lastOpen, "create_project")).toBe(false)
    expect(finishesSetup(NOTHING_DONE, "invite_teammate")).toBe(false)
    expect(
      finishesSetup(
        { ...NOTHING_DONE, invite_teammate: true },
        "create_project"
      )
    ).toBe(false)
  })
})
