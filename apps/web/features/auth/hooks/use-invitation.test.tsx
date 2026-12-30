import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }))
const apiData = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("sonner", () => ({ toast }))
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  apiData,
}))

const { useAcceptInvitation } = await import("./use-invitation")

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      {children}
    </QueryClientProvider>
  )
}

describe("useAcceptInvitation", () => {
  beforeEach(() => {
    router.replace.mockReset()
    router.refresh.mockReset()
    apiData.mockReset()
    toast.success.mockReset()
  })

  it("accepts with the token in the path and lands on the joined Workspace's dashboard", async () => {
    // The API has made the joined Workspace the User's `last_workspace_id`,
    // which is what the dashboard's layout resolves.
    apiData.mockResolvedValue({
      workspace_id: "ws_01j9xk3m4np6q7r8s9t0v1w2x4",
      workspace_name: "Acme",
      workspace_slug: "acme",
      role: "member",
    })
    const { result } = renderHook(() => useAcceptInvitation("tok_en-1"), {
      wrapper,
    })

    act(() => result.current.mutate())

    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith("/dashboard")
    )
    expect(router.refresh).toHaveBeenCalled()
    expect(apiData).toHaveBeenCalledWith("/invitations/tok_en-1/accept", {
      method: "POST",
    })
  })

  it("says which Workspace was joined, in a toast that outlives the navigation", async () => {
    apiData.mockResolvedValue({
      workspace_id: "ws_01j9xk3m4np6q7r8s9t0v1w2x4",
      workspace_name: "Acme",
      workspace_slug: "acme",
      role: "member",
    })
    const { result } = renderHook(() => useAcceptInvitation("tok_en-1"), {
      wrapper,
    })

    act(() => result.current.mutate())

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("You joined Acme")
    )
  })

  it("toasts nothing when the accept is refused", async () => {
    apiData.mockRejectedValue(new Error("refused"))
    const { result } = renderHook(() => useAcceptInvitation("tok_en-1"), {
      wrapper,
    })

    act(() => result.current.mutate())

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(toast.success).not.toHaveBeenCalled()
    expect(router.replace).not.toHaveBeenCalled()
  })
})
