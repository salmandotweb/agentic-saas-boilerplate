"use client"

import type { AuthSession, Login, Register } from "@acme/shared/schemas"
import { useMutation } from "@tanstack/react-query"
import { useRouter } from "next/navigation"

import { api, apiData, isApiError } from "@/lib/api"
import { AUTH_ROUTES, nextOrHome } from "@/lib/routes"

/**
 * The account's way in and out (scope 01). Each one ends by leaving the page
 * — signing in refreshes the route, signing out loads the next page afresh —
 * so the page it lands on renders from the session the API now holds, never
 * from what the browser held before.
 */

function useLand() {
  const router = useRouter()
  return (destination: string) => {
    router.replace(destination)
    router.refresh()
  }
}

/**
 * `POST /auth/login` — public. A `401` is the answer to a wrong password, not
 * an expired session, so it opts out of the app-wide redirect to `/sign-in`.
 * Past `loginAttempts` failures the address is locked out (`429`, scope 01).
 */
export function useSignIn(next: string | null) {
  const land = useLand()
  return useMutation({
    mutationFn: (body: Login) =>
      apiData<AuthSession>("/auth/login", { method: "POST", body }),
    onSuccess: () => land(nextOrHome(next)),
    // The form says the lockout's wait itself (`signInFailure`).
    meta: { skipAuthRedirect: true, skipRateLimitToast: true },
  })
}

/**
 * `POST /auth/register` — public. The account and its Workspace exist once
 * it answers, so a new User lands on the dashboard inside
 * `<first name>'s workspace`.
 */
export function useSignUp(next: string | null) {
  const land = useLand()
  return useMutation({
    mutationFn: (body: Register) =>
      apiData<AuthSession>("/auth/register", { method: "POST", body }),
    onSuccess: () => land(nextOrHome(next)),
    meta: { skipAuthRedirect: true },
  })
}

/**
 * `POST /auth/logout` — revokes this browser's session and clears the cookie.
 * A session that had already ended is signed out either way, so a `401`
 * lands on sign-in too. `to` sends the visitor somewhere other than
 * `/sign-in` afterwards — the invitation they were switching accounts for.
 *
 * It leaves by a full page load, not a client navigation. That drops the
 * query cache, the router cache and every mounted query at once, so nothing
 * the ended session read can be shown to the next one — and nothing in the
 * shell is left mounted to refetch without a session on the way out, which
 * clearing the cache under a live query would do, meeting a `401` and
 * racing a second redirect to sign-in.
 */
export function useSignOut() {
  return useMutation({
    mutationFn: async (to: string | undefined) => {
      try {
        await api<void>("/auth/logout", { method: "POST" })
      } catch (error) {
        if (!isApiError(error, "unauthenticated")) throw error
      }
      return to ?? AUTH_ROUTES.signIn
    },
    onSuccess: (to) => window.location.assign(to),
    meta: { skipAuthRedirect: true },
  })
}
