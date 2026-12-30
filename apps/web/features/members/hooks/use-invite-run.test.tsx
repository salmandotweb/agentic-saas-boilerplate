import { IDEMPOTENCY_KEY_HEADER } from "@acme/shared/constants"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ACME_WORKSPACE_ID } from "@/features/auth/fixtures"
import { ApiError } from "@/lib/api"

import { pendingInvitation } from "../fixtures"

/**
 * The invite dialog's run of sends and its `Idempotency-Key`s (architecture
 * 04 § Idempotency): one key per address and role while the dialog is open,
 * so a send tried again is the same request to the API, and a new key for
 * another role or a dialog opened again. The API is stubbed at `lib/api.ts`.
 */

const client = vi.hoisted(() => ({ apiData: vi.fn() }))

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  apiData: client.apiData,
}))

const { useInviteRun } = await import("./use-invite-run")

const LEE = "lee@example.com"
const lost = new ApiError(
  503,
  "upstream_unavailable",
  "The database did not answer in time."
)

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
}

/** The key each `POST` so far carried, in order. */
function keysSent(): string[] {
  return client.apiData.mock.calls.map(
    ([, init]) =>
      (init.headers as Record<string, string>)[IDEMPOTENCY_KEY_HEADER]!
  )
}

beforeEach(() => {
  client.apiData.mockReset()
})

describe("useInviteRun", () => {
  it("sends each address with a key of its own", async () => {
    client.apiData.mockResolvedValue(pendingInvitation(LEE, 1))
    const { result } = renderHook(
      () => useInviteRun(ACME_WORKSPACE_ID, () => undefined),
      { wrapper }
    )

    act(() => result.current.send([LEE, "kim@example.com"], "viewer"))
    await waitFor(() => expect(result.current.sending).toBe(false))

    expect(client.apiData).toHaveBeenCalledWith(
      `/workspaces/${ACME_WORKSPACE_ID}/members`,
      {
        method: "POST",
        body: { email: LEE, role: "viewer" },
        headers: {
          [IDEMPOTENCY_KEY_HEADER]: expect.stringMatching(/^[0-9a-f]{32}$/),
        },
      }
    )
    const [lee, kim] = keysSent()
    expect(lee).not.toBe(kim)
  })

  it("sends a refused address again under its first key", async () => {
    client.apiData
      .mockRejectedValueOnce(lost)
      .mockResolvedValueOnce(pendingInvitation(LEE, 1))
    const { result } = renderHook(
      () => useInviteRun(ACME_WORKSPACE_ID, () => undefined),
      { wrapper }
    )

    act(() => result.current.send([LEE], "member"))
    await waitFor(() =>
      expect(result.current.results[LEE]?.status).toBe("refused")
    )
    act(() => result.current.send([LEE], "member"))
    await waitFor(() =>
      expect(result.current.results[LEE]?.status).toBe("sent")
    )

    const [first, retry] = keysSent()
    expect(retry).toBe(first)
  })

  it("takes a new key for another role, and for a dialog opened again", async () => {
    client.apiData
      .mockRejectedValueOnce(lost)
      .mockRejectedValueOnce(lost)
      .mockResolvedValueOnce(pendingInvitation(LEE, 1))
    const { result } = renderHook(
      () => useInviteRun(ACME_WORKSPACE_ID, () => undefined),
      { wrapper }
    )

    act(() => result.current.send([LEE], "member"))
    await waitFor(() => expect(client.apiData).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(result.current.sending).toBe(false))
    act(() => result.current.send([LEE], "viewer"))
    await waitFor(() => expect(client.apiData).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(result.current.sending).toBe(false))
    // The dialog closes, and opens again.
    act(() => result.current.reset())
    act(() => result.current.send([LEE], "member"))
    await waitFor(() =>
      expect(result.current.results[LEE]?.status).toBe("sent")
    )

    const [member, viewer, reopened] = keysSent()
    expect(new Set([member, viewer, reopened]).size).toBe(3)
  })
})
