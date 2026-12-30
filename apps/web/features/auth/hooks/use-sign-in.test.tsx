import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api"

/**
 * Where each way in and out lands (scope 01 § Web auth boundary; scope 02's
 * sign-up row). The API is stubbed at `lib/api.ts`, the router at
 * `next/navigation` and the page load at `window.location`: what is asserted
 * is the destination.
 */

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }))
const client = vi.hoisted(() => ({ api: vi.fn(), apiData: vi.fn() }))
const location = { assign: vi.fn(), pathname: "/dashboard", search: "" }

vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  api: client.api,
  apiData: client.apiData,
}))

const { useSignIn, useSignOut, useSignUp } = await import("./use-sign-in")

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
}

const credentials = { email: "ada@example.com", password: "x" }

beforeEach(() => {
  router.replace.mockReset()
  router.refresh.mockReset()
  client.api.mockReset()
  client.apiData.mockReset()
  location.assign.mockReset()
  vi.stubGlobal("location", location)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("useSignIn", () => {
  it("returns to the path the gate carried in next", async () => {
    client.apiData.mockResolvedValue({})
    const { result } = renderHook(() => useSignIn("/settings/members"), {
      wrapper,
    })

    act(() => result.current.mutate(credentials))

    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith("/settings/members")
    )
    expect(router.refresh).toHaveBeenCalled()
    expect(client.apiData).toHaveBeenCalledWith("/auth/login", {
      method: "POST",
      body: credentials,
    })
  })

  it.each(["//evil.example", "/\\evil.example", "https://evil.example", null])(
    "lands on the dashboard for next=%s",
    async (next) => {
      client.apiData.mockResolvedValue({})
      const { result } = renderHook(() => useSignIn(next), { wrapper })

      act(() => result.current.mutate(credentials))

      await waitFor(() =>
        expect(router.replace).toHaveBeenCalledWith("/dashboard")
      )
    }
  )

  it("stays on the form when the API refuses", async () => {
    client.apiData.mockRejectedValue(
      new ApiError(401, "unauthenticated", "Email or password is incorrect.")
    )
    const { result } = renderHook(() => useSignIn(null), { wrapper })

    act(() => result.current.mutate(credentials))

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(router.replace).not.toHaveBeenCalled()
  })
})

describe("useSignUp", () => {
  it("lands a new account on the dashboard, where its workspace is", async () => {
    client.apiData.mockResolvedValue({})
    const { result } = renderHook(() => useSignUp(null), { wrapper })

    act(() => result.current.mutate({ ...credentials, name: "Ada Okafor" }))

    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith("/dashboard")
    )
    expect(client.apiData).toHaveBeenCalledWith("/auth/register", {
      method: "POST",
      body: { ...credentials, name: "Ada Okafor" },
    })
  })

  it("returns to an invitation it was sent from", async () => {
    client.apiData.mockResolvedValue({})
    const { result } = renderHook(() => useSignUp("/invite/tok"), { wrapper })

    act(() => result.current.mutate({ ...credentials, name: "Ada Okafor" }))

    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith("/invite/tok")
    )
  })
})

describe("useSignOut", () => {
  it("ends the session and loads sign-in afresh", async () => {
    client.api.mockResolvedValue(undefined)
    const { result } = renderHook(() => useSignOut(), { wrapper })

    act(() => result.current.mutate(undefined))

    await waitFor(() =>
      expect(location.assign).toHaveBeenCalledWith("/sign-in")
    )
    expect(client.api).toHaveBeenCalledWith("/auth/logout", { method: "POST" })
    expect(router.replace).not.toHaveBeenCalled()
  })

  it("treats a session that had already ended as signed out", async () => {
    client.api.mockRejectedValue(new ApiError(401, "unauthenticated", "No"))
    const { result } = renderHook(() => useSignOut(), { wrapper })

    act(() => result.current.mutate("/sign-in?next=%2Finvite%2Ftok"))

    await waitFor(() =>
      expect(location.assign).toHaveBeenCalledWith(
        "/sign-in?next=%2Finvite%2Ftok"
      )
    )
  })

  it("leaves without refetching anything the ended session read", async () => {
    client.api.mockResolvedValue(undefined)
    const roster = vi.fn().mockResolvedValue([])
    const { result } = renderHook(
      () => ({
        roster: useQuery({ queryKey: ["roster"], queryFn: roster }),
        signOut: useSignOut(),
      }),
      { wrapper }
    )
    await waitFor(() => expect(result.current.roster.isSuccess).toBe(true))

    act(() => result.current.signOut.mutate(undefined))

    await waitFor(() => expect(result.current.signOut.isSuccess).toBe(true))
    expect(location.assign).toHaveBeenCalledWith("/sign-in")
    expect(roster).toHaveBeenCalledOnce()
  })

  it("stays signed in, and says nothing itself, when the API fails", async () => {
    client.api.mockRejectedValue(new ApiError(500, "internal", "Down"))
    const { result } = renderHook(() => useSignOut(), { wrapper })

    act(() => result.current.mutate(undefined))

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(location.assign).not.toHaveBeenCalled()
  })
})
