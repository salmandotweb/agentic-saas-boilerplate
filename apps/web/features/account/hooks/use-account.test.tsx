import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from "vitest"

import { ApiError } from "@/lib/api"

import { currentSessionFixture, otherSessionFixtures } from "../fixtures"

/**
 * The account's writes from the web's side (scope 01): which request each
 * sends, what it refreshes, and where the two that end this browser's
 * session land. The API is stubbed at `lib/api.ts` and the router at
 * `next/navigation`.
 */

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }))
const client = vi.hoisted(() => ({
  api: vi.fn(),
  apiData: vi.fn(),
  apiAll: vi.fn(),
}))

vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  api: client.api,
  apiData: client.apiData,
  apiAll: client.apiAll,
}))

const {
  accountKeys,
  useChangePassword,
  useDeleteAccount,
  useRevokeSession,
  useSignOutEverywhere,
  useUpdateProfile,
} = await import("./use-account")

let queryClient: QueryClient
const assign = vi.fn()
let cookie: MockInstance<(value: string) => void>

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
}

beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  for (const fn of Object.values(router)) fn.mockReset()
  for (const fn of Object.values(client)) fn.mockReset()
  assign.mockReset()
  vi.stubGlobal("location", { ...window.location, assign })
  cookie = vi.spyOn(document, "cookie", "set")
})

afterEach(() => {
  vi.unstubAllGlobals()
  cookie.mockRestore()
})

describe("useRevokeSession", () => {
  it("ends that one session and reads the list again", async () => {
    client.api.mockResolvedValue(undefined)
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    const { result } = renderHook(() => useRevokeSession(), { wrapper })

    await act(() => result.current.mutateAsync(otherSessionFixtures[0]!.id))

    expect(client.api).toHaveBeenCalledWith(
      `/auth/sessions/${otherSessionFixtures[0]!.id}`,
      { method: "DELETE" }
    )
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: accountKeys.sessions(),
    })
  })
})

describe("useSignOutEverywhere", () => {
  it("ends every session and leaves for sign-in, which says so, by a full page load", async () => {
    client.api.mockResolvedValue(undefined)
    const { result } = renderHook(() => useSignOutEverywhere(), { wrapper })

    await act(() => result.current.mutateAsync())

    expect(client.api).toHaveBeenCalledWith("/auth/sessions", {
      method: "DELETE",
    })
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith("/sign-in?left=everywhere")
    )
    // Marked for sign-in alone, so a link from elsewhere cannot say it.
    expect(cookie).toHaveBeenCalledWith(
      "acme_left=everywhere; Max-Age=60; Path=/sign-in; SameSite=Strict"
    )
  })
})

describe("useUpdateProfile", () => {
  it("patches the name and refreshes the envelope", async () => {
    client.apiData.mockResolvedValue({})
    const { result } = renderHook(() => useUpdateProfile(), { wrapper })

    await act(() => result.current.mutateAsync({ name: "Ada King" }))

    expect(client.apiData).toHaveBeenCalledWith("/auth/me", {
      method: "PATCH",
      body: { name: "Ada King" },
    })
    expect(router.refresh).toHaveBeenCalledOnce()
  })
})

describe("useChangePassword", () => {
  it("sends both passwords and reads the sessions again, the others having ended", async () => {
    client.apiData.mockResolvedValue({})
    queryClient.setQueryData(accountKeys.sessions(), [
      currentSessionFixture,
      ...otherSessionFixtures,
    ])
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    const { result } = renderHook(() => useChangePassword(), { wrapper })

    const body = {
      current_password: "correct horse battery staple",
      password: "a brand new passphrase",
    }
    await act(() => result.current.mutateAsync(body))

    expect(client.apiData).toHaveBeenCalledWith("/auth/me", {
      method: "PATCH",
      body,
    })
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: accountKeys.sessions(),
    })
  })
})

describe("useDeleteAccount", () => {
  it("leaves for sign-in, which says the account was deleted, once it is gone", async () => {
    client.api.mockResolvedValue(undefined)
    const { result } = renderHook(() => useDeleteAccount(), { wrapper })

    await act(() => result.current.mutateAsync())

    expect(client.api).toHaveBeenCalledWith("/auth/me", { method: "DELETE" })
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith("/sign-in?left=deleted")
    )
    expect(cookie).toHaveBeenCalledWith(
      "acme_left=deleted; Max-Age=60; Path=/sign-in; SameSite=Strict"
    )
  })

  it("stays put when the API refuses it while the account owns a Workspace", async () => {
    client.api.mockRejectedValue(
      new ApiError(409, "conflict", "You own Ada's workspace.")
    )
    const { result } = renderHook(() => useDeleteAccount(), { wrapper })

    await act(() => result.current.mutateAsync().catch(() => {}))

    await waitFor(() =>
      expect(result.current.error).toMatchObject({ code: "conflict" })
    )
    expect(assign).not.toHaveBeenCalled()
  })
})
