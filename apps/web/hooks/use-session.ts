"use client"

import type {
  MemberRole,
  SessionEnvelope,
  UpdateUserPreferences,
} from "@acme/shared"
import type { Theme } from "@acme/shared/constants/enums"
import { useMutation } from "@tanstack/react-query"
import { useTheme } from "next-themes"
import { useRouter } from "next/navigation"
import {
  createContext,
  createElement,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useTransition,
} from "react"

import { activeWorkspace, type SessionWorkspace } from "@/lib/active-workspace"
import { apiData } from "@/lib/api"
import { toastFailure } from "@/lib/query-client"
import { HOME_ROUTE } from "@/lib/routes"

export type { SessionWorkspace }

/**
 * The session as client components see it: `GET /auth/me`'s envelope
 *, read once by the `(app)` layout on the server and handed down
 * here, plus the Workspace the shell is in. Nothing on the client fetches it
 * again: a change that moves it — a switch, an accepted invitation, a
 * verified address — refreshes the route, and the layout reads it afresh.
 */
export type Session = SessionEnvelope & {
  /** Resolved by `activeWorkspace()`; null only for a User with none. */
  workspace: SessionWorkspace | null
}

const SessionContext = createContext<Session | null>(null)

/**
 * Mounted by the `(app)` layout with the envelope it just read. It also puts
 * the account's stored theme on this browser as the shell mounts — at sign-in
 * on a new browser, without a reload (scope 08, Theme) — and `next-themes`
 * keeps a local copy, so every later load in this browser paints in it from
 * the first frame.
 */
export function SessionProvider({
  session,
  children,
}: {
  session: SessionEnvelope
  children: ReactNode
}) {
  const value = useMemo<Session>(
    () => ({ ...session, workspace: activeWorkspace(session) }),
    [session]
  )
  useStoredTheme(session.preferences.theme)
  return createElement(SessionContext.Provider, { value }, children)
}

/**
 * Applies `user_preferences.theme` once, when the shell mounts: the envelope
 * is the account's choice, and this browser's copy follows it. Once only, so
 * a toggle made here is never undone by an envelope read before its write
 * landed; a choice made on another browser arrives with the next sign-in or
 * full load. The marketing pages have no session and keep the local copy.
 */
function useStoredTheme(stored: Theme) {
  const { theme, setTheme } = useTheme()
  const applied = useRef(false)
  useEffect(() => {
    if (applied.current) return
    applied.current = true
    if (theme !== stored) setTheme(stored)
  }, [stored, theme, setTheme])
}

/** The signed-in User's session. Only under the `(app)` layout. */
export function useSession(): Session {
  const session = useContext(SessionContext)
  if (!session) {
    throw new Error("useSession() is only available under the (app) layout.")
  }
  return session
}

/**
 * The zone the account chose (`user_preferences.timezone`), or `null` — none
 * chosen, or outside the `(app)` layout, as on an invitation landing or in
 * the gallery — where a time is shown in the browser's own zone
 * (`Timestamp`). Unlike `useSession()`, safe anywhere.
 */
export function useAccountTimeZone(): string | null {
  return useContext(SessionContext)?.preferences.timezone ?? null
}

/**
 * The reader's role in the active Workspace, or `null` — no Workspace, or
 * outside the `(app)` layout, as in the gallery. Unlike `useSession()`, safe
 * anywhere: a shared notice reads it to decide what it offers
 * (`PlanLimitNotice`).
 */
export function useActiveRole(): MemberRole | null {
  return useContext(SessionContext)?.workspace?.role ?? null
}

/** `PATCH /auth/me/preferences`: any subset, returning the whole row. */
function updatePreferences(body: UpdateUserPreferences) {
  return apiData<SessionEnvelope["preferences"]>("/auth/me/preferences", {
    method: "PATCH",
    body,
  })
}

/**
 * Switching Workspace writes `last_workspace_id` and lands on that
 * Workspace's dashboard (scope 02, 08); the next sign-in restores it, because the layout
 * resolves the active Workspace from the preference. The switcher's menu has
 * closed by the time the write fails, so a failure is a toast.
 *
 * `isPending` holds from the choice until the new page has rendered — the
 * write, then the navigation, as one transition — and `variables` is the
 * Workspace chosen, so the switcher can name it while it lands. A caller
 * that switches in order to open one of the Workspace's own pages — the
 * account's "Switch and open settings" — names it as `destination`.
 */
export function useSwitchWorkspace(destination: string = HOME_ROUTE) {
  const router = useRouter()
  const [landing, startLanding] = useTransition()
  const mutation = useMutation({
    mutationFn: (workspaceId: string) =>
      updatePreferences({ last_workspace_id: workspaceId }),
    onSuccess: () =>
      startLanding(() => {
        router.push(destination)
        router.refresh()
      }),
    onError: (error) => toastFailure("The workspace was not switched.", error),
  })
  return { ...mutation, isPending: mutation.isPending || landing }
}

/**
 * Opening an item's page moves the shell to the item's Workspace: an item
 * route works from any context (ADR-006), and the item may belong to another
 * of the User's Workspaces. Writes `last_workspace_id` and reads the page
 * again. Nothing was chosen in a menu, so a failure is not announced: the
 * page shows the item either way, and only the switcher lags.
 */
export function useRememberWorkspace() {
  const router = useRouter()
  return useMutation({
    mutationFn: (workspaceId: string) =>
      updatePreferences({ last_workspace_id: workspaceId }),
    onSuccess: () => router.refresh(),
  })
}

/**
 * "Dismiss" on the onboarding card: writes `onboarding_dismissed_at`, the one
 * onboarding fact that is stored (scope 08), and refreshes the route, so the
 * card is gone. The button is still on screen when this fails, so the card
 * says so beside it.
 */
export function useDismissOnboarding() {
  const router = useRouter()
  return useMutation({
    mutationFn: () =>
      updatePreferences({ onboarding_dismissed_at: new Date().toISOString() }),
    onSuccess: () => router.refresh(),
  })
}

/**
 * `/account`'s time zone and theme, and the shell's theme toggle and sidebar
 * (scope 01, 08): a subset of `user_preferences`, then a refresh, so every
 * page reads the stored values from the envelope. The form is on screen when
 * it fails, so it says so there; the shell's writers toast.
 */
export function useSavePreferences() {
  const router = useRouter()
  return useMutation({
    mutationFn: (body: UpdateUserPreferences) => updatePreferences(body),
    onSuccess: () => router.refresh(),
  })
}

/**
 * Light or dark, the other one from what this browser shows: the top bar's
 * toggle, `D` and the palette's "Toggle theme" (scope 08). The browser turns
 * at once and `user_preferences.theme` is written behind it, so the choice
 * follows the account to the next browser it signs in on. The control has
 * done its work by the time a write fails, so that is a toast.
 */
export function useToggleTheme(): () => void {
  const { resolvedTheme, setTheme } = useTheme()
  const { mutate } = useSavePreferences()
  return () => {
    const next: Theme = resolvedTheme === "dark" ? "light" : "dark"
    setTheme(next)
    mutate(
      { theme: next },
      {
        onError: (error) =>
          toastFailure("The theme was not saved to your account.", error),
      }
    )
  }
}

/**
 * The sidebar collapsed to its icons, or opened again, written to
 * `user_preferences.sidebar_collapsed`, so a reload and the account's next
 * browser open it the same way (scope 08). The sidebar has already moved when
 * a write fails, so that is a toast.
 */
export function useSaveRail(): (collapsed: boolean) => void {
  const { mutate } = useSavePreferences()
  return (collapsed) =>
    mutate(
      { sidebar_collapsed: collapsed },
      {
        onError: (error) =>
          toastFailure(
            "The sidebar setting was not saved to your account.",
            error
          ),
      }
    )
}
