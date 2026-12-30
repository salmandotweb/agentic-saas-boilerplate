import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ACME_WORKSPACE_ID } from "@/features/auth/fixtures"
import { ApiError } from "@/lib/api"

import { memberFixtures } from "../fixtures"

/**
 * "Leave workspace" (scope 02): the caller's own Member row deleted, then
 * off the Workspace just left — to the dashboard of whichever one the
 * envelope now resolves. The API is stubbed at `lib/api.ts`.
 */

const router = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}))
const client = vi.hoisted(() => ({ api: vi.fn() }))

vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  api: client.api,
}))

const { useLeaveWorkspace } = await import("./use-members")

const sam = memberFixtures[1]!

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
}

beforeEach(() => {
  router.replace.mockReset()
  router.refresh.mockReset()
  client.api.mockReset()
})

describe("useLeaveWorkspace", () => {
  it("removes the caller's own row, then lands on the dashboard the envelope resolves next", async () => {
    client.api.mockResolvedValue(undefined)
    const { result } = renderHook(
      () => useLeaveWorkspace(ACME_WORKSPACE_ID, sam.user_id),
      { wrapper }
    )

    await act(() => result.current.mutateAsync())

    expect(client.api).toHaveBeenCalledWith(
      `/workspaces/${ACME_WORKSPACE_ID}/members/${sam.user_id}`,
      { method: "DELETE" }
    )
    expect(router.replace).toHaveBeenCalledWith("/dashboard")
    expect(router.refresh).toHaveBeenCalled()
  })

  it("stays put when the API refuses, for the dialog to say why", async () => {
    client.api.mockRejectedValue(
      new ApiError(
        409,
        "conflict",
        "You own this workspace. Transfer it to another member before you leave."
      )
    )
    const { result } = renderHook(
      () => useLeaveWorkspace(ACME_WORKSPACE_ID, sam.user_id),
      { wrapper }
    )

    await act(() => result.current.mutateAsync().catch(() => undefined))

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(router.replace).not.toHaveBeenCalled()
    expect(router.refresh).not.toHaveBeenCalled()
  })
})
