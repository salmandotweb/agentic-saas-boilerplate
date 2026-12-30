import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import {
  ACME_WORKSPACE_ID,
  ADA_WORKSPACE_ID,
  sessionFixture,
} from "@/features/auth/fixtures"
import { SessionProvider } from "@/hooks/use-session"

/**
 * Scope 08, Switcher: an item route opened from a link moves the switcher to
 * that item's Workspace — here a Project's page (`/projects/:projectId`),
 * which a link can reach from another Workspace since item routes are by id.
 */

const router = vi.hoisted(() => ({ refresh: vi.fn() }))
const apiData = vi.hoisted(() => vi.fn())

vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  apiData,
}))

const { RememberWorkspace } = await import("./remember-workspace")

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <SessionProvider
        session={{
          ...sessionFixture,
          preferences: {
            ...sessionFixture.preferences,
            last_workspace_id: ADA_WORKSPACE_ID,
          },
        }}
      >
        {children}
      </SessionProvider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  apiData.mockReset()
  apiData.mockResolvedValue(sessionFixture.preferences)
  router.refresh.mockReset()
})

describe("RememberWorkspace", () => {
  it("moves the switcher to another Workspace's item, once", async () => {
    const { rerender } = render(
      <RememberWorkspace workspaceId={ACME_WORKSPACE_ID} />,
      { wrapper: Wrapper }
    )

    await waitFor(() =>
      expect(apiData).toHaveBeenCalledWith("/auth/me/preferences", {
        method: "PATCH",
        body: { last_workspace_id: ACME_WORKSPACE_ID },
      })
    )
    await waitFor(() => expect(router.refresh).toHaveBeenCalledOnce())
    rerender(<RememberWorkspace workspaceId={ACME_WORKSPACE_ID} />)
    expect(apiData).toHaveBeenCalledOnce()
  })

  it("writes nothing for an item in the active Workspace", () => {
    render(<RememberWorkspace workspaceId={ADA_WORKSPACE_ID} />, {
      wrapper: Wrapper,
    })

    expect(apiData).not.toHaveBeenCalled()
  })
})
