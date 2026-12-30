import type {
  SessionEnvelope,
  Theme,
  UpdateUserPreferences,
} from "@acme/shared"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import { type ReactNode, Suspense, use, useEffect, useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import {
  ACME_WORKSPACE_ID,
  ADA_WORKSPACE_ID,
  sessionFixture,
} from "@/features/auth/fixtures"
import { activeWorkspace } from "@/lib/active-workspace"
import { ApiError } from "@/lib/api"

const router = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
}))
const apiData = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ error: vi.fn() }))
// This browser's `next-themes` copy: what it holds, and what it is told.
const theme = vi.hoisted(() => ({
  theme: "light" as string | undefined,
  resolvedTheme: "light",
  setTheme: vi.fn(),
}))

vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("next-themes", () => ({ useTheme: () => theme }))
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  apiData,
}))
vi.mock("sonner", () => ({ toast }))

const {
  SessionProvider,
  useDismissOnboarding,
  useSavePreferences,
  useSaveRail,
  useSession,
  useSwitchWorkspace,
  useToggleTheme,
} = await import("./use-session")

function withSession(lastWorkspaceId: string | null) {
  const session = {
    ...sessionFixture,
    preferences: {
      ...sessionFixture.preferences,
      last_workspace_id: lastWorkspaceId,
    },
  }
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={new QueryClient()}>
        <SessionProvider session={session}>{children}</SessionProvider>
      </QueryClientProvider>
    )
  }
}

/**
 * The page a switch lands on, as the real router renders it: what
 * `router.refresh()` starts inside the switch's transition suspends until
 * the test calls `land()`, as a server render does until its payload
 * arrives. The mocked router is otherwise synchronous, and a transition
 * with nothing to wait for would end at once.
 */
function landingPage() {
  let land: () => void = () => {}
  const landed = new Promise<void>((resolve) => {
    land = resolve
  })
  let show: (next: Promise<void>) => void = () => {}
  function Page() {
    const [waiting, setWaiting] = useState<Promise<void> | null>(null)
    useEffect(() => {
      show = setWaiting
    }, [])
    if (waiting) use(waiting)
    return null
  }
  router.refresh.mockImplementation(() => show(landed))
  return { Page, land: () => act(async () => land()) }
}

/** `withSession`'s providers, with the page a switch lands on beside the hook. */
function withLandingPage(lastWorkspaceId: string | null, Page: () => null) {
  const Providers = withSession(lastWorkspaceId)
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <Providers>
        <Suspense fallback={null}>
          <Page />
          {children}
        </Suspense>
      </Providers>
    )
  }
}

/** A few turns of the event loop, for anything scheduled to settle. */
function settle() {
  return act(() => new Promise((resolve) => setTimeout(resolve, 20)))
}

beforeEach(() => {
  router.push.mockReset()
  router.refresh.mockReset()
  apiData.mockReset()
  apiData.mockResolvedValue(sessionFixture.preferences)
  toast.error.mockReset()
  theme.theme = "light"
  theme.resolvedTheme = "light"
  theme.setTheme.mockReset()
})

describe("useSession", () => {
  it("gives client components the envelope and the Workspace the User was last in", () => {
    const { result } = renderHook(() => useSession(), {
      wrapper: withSession(ACME_WORKSPACE_ID),
    })

    expect(result.current.user.email).toBe("ada@example.com")
    expect(result.current.workspaces).toHaveLength(2)
    expect(result.current.workspace?.id).toBe(ACME_WORKSPACE_ID)
    expect(result.current.workspace?.role).toBe("member")
  })

  it("is only available under the (app) layout", () => {
    expect(() => renderHook(() => useSession())).toThrow(/\(app\) layout/)
  })
})

describe("useSwitchWorkspace", () => {
  it("remembers the choice and lands on that dashboard", async () => {
    const { result } = renderHook(() => useSwitchWorkspace(), {
      wrapper: withSession(ADA_WORKSPACE_ID),
    })

    act(() => result.current.mutate(ACME_WORKSPACE_ID))

    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/dashboard"))
    expect(router.refresh).toHaveBeenCalled()
    expect(apiData).toHaveBeenCalledWith("/auth/me/preferences", {
      method: "PATCH",
      body: { last_workspace_id: ACME_WORKSPACE_ID },
    })
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("lands on the page a caller names instead, still in that Workspace", async () => {
    const { result } = renderHook(() => useSwitchWorkspace("/settings"), {
      wrapper: withSession(ADA_WORKSPACE_ID),
    })

    act(() => result.current.mutate(ACME_WORKSPACE_ID))

    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/settings"))
    expect(router.push).not.toHaveBeenCalledWith("/dashboard")
    expect(router.refresh).toHaveBeenCalled()
    expect(apiData).toHaveBeenCalledWith("/auth/me/preferences", {
      method: "PATCH",
      body: { last_workspace_id: ACME_WORKSPACE_ID },
    })
  })

  it("is pending, with the Workspace chosen, until the choice is saved and the page lands", async () => {
    let save: (value: unknown) => void = () => {}
    apiData.mockReturnValue(new Promise((resolve) => (save = resolve)))
    const page = landingPage()
    const { result } = renderHook(() => useSwitchWorkspace(), {
      wrapper: withLandingPage(ADA_WORKSPACE_ID, page.Page),
    })

    act(() => result.current.mutate(ACME_WORKSPACE_ID))

    await waitFor(() => expect(result.current.isPending).toBe(true))
    expect(result.current.variables).toBe(ACME_WORKSPACE_ID)
    expect(router.push).not.toHaveBeenCalled()

    // Saved: the navigation has started, and the page has not landed.
    await act(async () => save(sessionFixture.preferences))
    await waitFor(() => expect(router.refresh).toHaveBeenCalled())
    expect(router.push).toHaveBeenCalledWith("/dashboard")
    await settle()
    expect(result.current.isPending).toBe(true)
    expect(result.current.variables).toBe(ACME_WORKSPACE_ID)

    await page.land()

    await waitFor(() => expect(result.current.isPending).toBe(false))
  })

  it("says so, and stays put, when the choice is not saved", async () => {
    apiData.mockRejectedValue(
      new ApiError(500, "internal", "Something went wrong on our side.")
    )
    const { result } = renderHook(() => useSwitchWorkspace(), {
      wrapper: withSession(ADA_WORKSPACE_ID),
    })

    act(() => result.current.mutate(ACME_WORKSPACE_ID))

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "The workspace was not switched.",
        { description: "Something went wrong on our side." }
      )
    )
    expect(router.push).not.toHaveBeenCalled()
    expect(router.refresh).not.toHaveBeenCalled()
  })
})

describe("useDismissOnboarding", () => {
  it("stores when Got it was pressed and derives the card again", async () => {
    const { result } = renderHook(() => useDismissOnboarding(), {
      wrapper: withSession(ADA_WORKSPACE_ID),
    })

    act(() => result.current.mutate())

    await waitFor(() => expect(router.refresh).toHaveBeenCalledOnce())
    expect(apiData).toHaveBeenCalledWith("/auth/me/preferences", {
      method: "PATCH",
      body: { onboarding_dismissed_at: expect.any(String) },
    })
    const { body } = apiData.mock.calls[0]![1] as {
      body: { onboarding_dismissed_at: string }
    }
    expect(Number.isNaN(Date.parse(body.onboarding_dismissed_at))).toBe(false)
  })

  it("leaves the card as it was when the write fails, with no toast", async () => {
    apiData.mockRejectedValueOnce(
      new ApiError(500, "internal", "Something broke.", "req_1")
    )
    const { result } = renderHook(() => useDismissOnboarding(), {
      wrapper: withSession(ADA_WORKSPACE_ID),
    })

    act(() => result.current.mutate())

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(router.refresh).not.toHaveBeenCalled()
    // The button is still on screen, so the card says it, not a toast.
    expect(toast.error).not.toHaveBeenCalled()
  })
})

describe("useSavePreferences", () => {
  it("writes the time zone and theme /account changed, then reads the envelope again", async () => {
    const { result } = renderHook(() => useSavePreferences(), {
      wrapper: withSession(ADA_WORKSPACE_ID),
    })

    act(() =>
      result.current.mutate({ timezone: "Europe/London", theme: "dark" })
    )

    await waitFor(() => expect(router.refresh).toHaveBeenCalledOnce())
    expect(apiData).toHaveBeenCalledWith("/auth/me/preferences", {
      method: "PATCH",
      body: { timezone: "Europe/London", theme: "dark" },
    })
  })
})

// Scope 02's "Workspace switcher and multi-workspace membership" and scope
// 08's shell row (the top bar's switcher): the switcher's write is what the
// next sign-in opens. `members.e2e-spec.ts` proves the API keeps
// `last_workspace_id` across a sign-out and a sign-in; this is the web's half.
describe("the Workspace chosen last, across a sign-in", () => {
  function provider(session: SessionEnvelope) {
    return function Wrapper({ children }: { children: ReactNode }) {
      return <SessionProvider session={session}>{children}</SessionProvider>
    }
  }

  it("opens the next sign-in's shell in the Workspace the switcher last wrote", async () => {
    const switcher = renderHook(() => useSwitchWorkspace(), {
      wrapper: withSession(ADA_WORKSPACE_ID),
    })
    act(() => switcher.result.current.mutate(ACME_WORKSPACE_ID))
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/dashboard"))
    const [, { body }] = apiData.mock.calls[0] as [
      string,
      { body: UpdateUserPreferences },
    ]

    // The envelope the next sign-in reads carries what was stored.
    const nextSignIn: SessionEnvelope = {
      ...sessionFixture,
      preferences: {
        ...sessionFixture.preferences,
        last_workspace_id: null,
        ...body,
      },
    }
    const { result } = renderHook(() => useSession(), {
      wrapper: provider(nextSignIn),
    })

    expect(result.current.workspace?.id).toBe(ACME_WORKSPACE_ID)
    expect(result.current.workspace?.role).toBe("member")
    // The layout's server read resolves the same Workspace.
    expect(activeWorkspace(nextSignIn)?.id).toBe(ACME_WORKSPACE_ID)
  })

  it("opens the first Workspace left once the one chosen last was left", () => {
    // Leaving drops the Workspace from the envelope; the preference still
    // names it, and is passed over.
    const afterLeaving: SessionEnvelope = {
      ...sessionFixture,
      preferences: {
        ...sessionFixture.preferences,
        last_workspace_id: ACME_WORKSPACE_ID,
      },
      workspaces: sessionFixture.workspaces.filter(
        (workspace) => workspace.id !== ACME_WORKSPACE_ID
      ),
    }
    const { result } = renderHook(() => useSession(), {
      wrapper: provider(afterLeaving),
    })

    expect(result.current.workspace?.id).toBe(ADA_WORKSPACE_ID)
    expect(result.current.workspaces).toHaveLength(1)
  })
})

/** The envelope, and a query client for the preference writes. */
function withEnvelope(session: SessionEnvelope) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { mutations: { retry: false } } })
        }
      >
        <SessionProvider session={session}>{children}</SessionProvider>
      </QueryClientProvider>
    )
  }
}

function storing(stored: Theme): SessionEnvelope {
  return {
    ...sessionFixture,
    preferences: { ...sessionFixture.preferences, theme: stored },
  }
}

describe("the stored theme (scope 08, Theme with system, light and dark)", () => {
  it("applies the account's theme as the shell mounts on a browser that holds another", () => {
    // A second browser, signing in: its local copy says light.
    const { rerender } = renderHook(() => useSession(), {
      wrapper: withEnvelope(storing("dark")),
    })

    expect(theme.setTheme).toHaveBeenCalledExactlyOnceWith("dark")
    // A later envelope read — a refresh — does not apply it again.
    rerender()
    expect(theme.setTheme).toHaveBeenCalledOnce()
  })

  it("leaves a browser alone that already paints in it", () => {
    theme.theme = "dark"
    renderHook(() => useSession(), { wrapper: withEnvelope(storing("dark")) })

    expect(theme.setTheme).not.toHaveBeenCalled()
  })

  it("puts back system when that is what the account holds", () => {
    renderHook(() => useSession(), { wrapper: withEnvelope(storing("system")) })

    expect(theme.setTheme).toHaveBeenCalledExactlyOnceWith("system")
  })
})

describe("useToggleTheme", () => {
  it("turns this browser at once and writes the theme to the account", async () => {
    theme.theme = "system"
    theme.resolvedTheme = "dark"
    const { result } = renderHook(() => useToggleTheme(), {
      wrapper: withEnvelope(storing("system")),
    })

    act(() => result.current())

    expect(theme.setTheme).toHaveBeenLastCalledWith("light")
    await waitFor(() =>
      expect(apiData).toHaveBeenCalledWith("/auth/me/preferences", {
        method: "PATCH",
        body: { theme: "light" },
      })
    )
    await waitFor(() => expect(router.refresh).toHaveBeenCalled())
  })

  it("says so when the account did not take it", async () => {
    apiData.mockRejectedValue(
      new ApiError(500, "internal", "Something went wrong on our side.")
    )
    const { result } = renderHook(() => useToggleTheme(), {
      wrapper: withEnvelope(storing("light")),
    })

    act(() => result.current())

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "The theme was not saved to your account.",
        { description: "Something went wrong on our side." }
      )
    )
  })
})

describe("useSaveRail", () => {
  it("writes sidebar_collapsed, which the next browser's envelope carries", async () => {
    const { result } = renderHook(() => useSaveRail(), {
      wrapper: withEnvelope(sessionFixture),
    })

    act(() => result.current(true))

    await waitFor(() =>
      expect(apiData).toHaveBeenCalledWith("/auth/me/preferences", {
        method: "PATCH",
        body: { sidebar_collapsed: true },
      })
    )
  })
})
