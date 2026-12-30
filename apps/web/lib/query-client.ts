import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { isApiError } from "@/lib/api"
import { rateLimited } from "@/lib/rate-limited"
import { sessionEndedUrl } from "@/lib/session-ended"

export const queryConfig = {
  /** Long enough that a tab switch does not restart every request. */
  staleTimeMs: 30_000,
  /** Total attempts, including the first. */
  attempts: 2,
} as const

/**
 * A query or mutation that handles `unauthenticated` itself — reading the
 * session on a public page, for one — opts out with
 * `meta: { skipAuthRedirect: true }`; one whose form says a `429` in place
 * — the sign-in lockout, a password change — with
 * `meta: { skipRateLimitToast: true }`, so the reader is not told twice.
 */
type QueryMeta = { skipAuthRedirect?: boolean; skipRateLimitToast?: boolean }

/**
 * Two failures are worth handling once, centrally, rather than in every hook:
 * the session ended, and the API asked us to slow down.
 */
function onError(error: unknown, meta?: QueryMeta): void {
  if (typeof window === "undefined") return

  if (isApiError(error, "unauthenticated") && !meta?.skipAuthRedirect) {
    const next = `${window.location.pathname}${window.location.search}`
    // With the reason, so the sign-in card says why they are there.
    window.location.assign(sessionEndedUrl(next))
    return
  }

  if (isApiError(error, "rate_limited") && !meta?.skipRateLimitToast) {
    // The forms' own sentence: a wait past a minute reads in minutes, never
    // as "700 seconds".
    toast.error(rateLimited(error))
  }
}

/**
 * Says that a write failed, for a control with nowhere on screen to say it —
 * a menu item closes as it is chosen. The problem document's own sentence is
 * the description. Silent for the two failures `onError` above already
 * answers: an ended session is on its way to sign-in, and a `429` has its
 * own toast.
 */
export function toastFailure(title: string, error: unknown): void {
  if (isApiError(error, "unauthenticated") || isApiError(error, "rate_limited"))
    return
  toast.error(title, {
    description: isApiError(error)
      ? error.message
      : "Acme could not be reached. Check your connection and try again.",
  })
}

/**
 * One client per mounted account — server data is never shared between users
 * or between requests, so this is a factory, not a module-level singleton.
 */
export function makeQueryClient(): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) =>
        onError(error, query.meta as QueryMeta | undefined),
    }),
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) =>
        onError(error, mutation.meta as QueryMeta | undefined),
    }),
    defaultOptions: {
      queries: {
        staleTime: queryConfig.staleTimeMs,
        refetchOnWindowFocus: false,
        // A 4xx will not become a 2xx by asking again; a 5xx might.
        retry: (attempt: number, error: unknown) =>
          attempt < queryConfig.attempts &&
          (!isApiError(error) || error.status >= 500),
      },
    },
  })
}
