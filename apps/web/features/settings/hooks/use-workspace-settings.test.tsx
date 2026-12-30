import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ADA_WORKSPACE_ID } from "@/features/auth/fixtures"
import { memberKeys } from "@/features/members/hooks/use-members"
import { memberFixtures } from "@/features/members/fixtures"
import { ApiError } from "@/lib/api"
import { HOME_ROUTE } from "@/lib/routes"

/**
 * Transferring ownership from `/settings` (scope 02): one `POST` naming the
 * new owner by their User id, then the route read again — the caller's role
 * in the envelope is `admin` now — and the Members list, whose roles both
 * moved, refetched. Deleting lands on the dashboard with a toast saying it
 * went through. The API is stubbed at `lib/api.ts`.
 */

const router = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}))
const client = vi.hoisted(() => ({ api: vi.fn(), apiData: vi.fn() }))
const toaster = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  api: client.api,
  apiData: client.apiData,
}))
vi.mock("sonner", () => ({ toast: toaster }))

const { useDeleteWorkspace, useTransferWorkspace } =
  await import("./use-workspace-settings")

const sam = memberFixtures[1]!

function setup() {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  const invalidate = vi.spyOn(queryClient, "invalidateQueries")
  function wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )
  }
  const hook = renderHook(() => useTransferWorkspace(ADA_WORKSPACE_ID), {
    wrapper,
  })
  return { hook, invalidate }
}

beforeEach(() => {
  router.refresh.mockReset()
  router.replace.mockReset()
  client.api.mockReset()
  client.apiData.mockReset()
  toaster.success.mockReset()
})

describe("useTransferWorkspace", () => {
  it("names the new owner by id alone, then reads the session and the Members again", async () => {
    client.apiData.mockResolvedValue({ id: ADA_WORKSPACE_ID })
    const { hook, invalidate } = setup()

    await act(() => hook.result.current.mutateAsync(sam))

    expect(client.apiData).toHaveBeenCalledWith(
      `/workspaces/${ADA_WORKSPACE_ID}/transfer`,
      { method: "POST", body: { user_id: sam.user_id } }
    )
    expect(router.refresh).toHaveBeenCalled()
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: memberKeys.list(ADA_WORKSPACE_ID),
    })
    // The row says who owns it now from what was sent.
    await waitFor(() =>
      expect(hook.result.current.variables?.name).toBe("Sam Reyes")
    )
  })

  it("changes nothing on screen when the API refuses", async () => {
    client.apiData.mockRejectedValue(
      new ApiError(
        404,
        "not_found",
        "That person is not a member of this workspace."
      )
    )
    const { hook } = setup()

    await act(() => hook.result.current.mutateAsync(sam).catch(() => undefined))

    await waitFor(() => expect(hook.result.current.isError).toBe(true))
    expect(router.refresh).not.toHaveBeenCalled()
  })
})

describe("useDeleteWorkspace", () => {
  function setupDelete() {
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    })
    function wrapper({ children }: { children: ReactNode }) {
      return (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      )
    }
    return renderHook(
      () => useDeleteWorkspace(ADA_WORKSPACE_ID, "Ada's workspace"),
      { wrapper }
    )
  }

  it("lands on the dashboard and says the workspace is gone", async () => {
    client.api.mockResolvedValue(undefined)
    const hook = setupDelete()

    await act(() => hook.result.current.mutateAsync())

    expect(client.api).toHaveBeenCalledWith(`/workspaces/${ADA_WORKSPACE_ID}`, {
      method: "DELETE",
    })
    expect(toaster.success).toHaveBeenCalledWith("Ada's workspace deleted")
    expect(router.replace).toHaveBeenCalledWith(HOME_ROUTE)
    expect(router.refresh).toHaveBeenCalled()
  })

  it("stays put, with no toast, when the API refuses", async () => {
    client.api.mockRejectedValue(
      new ApiError(403, "forbidden", "Only the owner can delete a workspace.")
    )
    const hook = setupDelete()

    await act(() => hook.result.current.mutateAsync().catch(() => undefined))

    await waitFor(() => expect(hook.result.current.isError).toBe(true))
    expect(toaster.success).not.toHaveBeenCalled()
    expect(router.replace).not.toHaveBeenCalled()
  })
})
