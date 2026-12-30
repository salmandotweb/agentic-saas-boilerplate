import { signInUrl } from "@/lib/routes"

/**
 * The `?left=` reason `/sign-in` opens with when a session ended under its
 * visitor — it ran out, or was signed out from another browser — beside the
 * account's own two, `ACCOUNT_DELETED_ROUTE` and `SIGNED_OUT_EVERYWHERE_ROUTE`
 * in `lib/routes.ts`. The card says it only to a browser still holding the
 * cookie of a session the API refuses (`holdsEndedSession` in
 * `lib/session.ts`), so a link from elsewhere cannot make it say so.
 */
export const SESSION_ENDED_REASON = "ended"

/** `signInUrl(next)`, saying why: the session this browser held has ended. */
export function sessionEndedUrl(next?: string | null): string {
  const url = signInUrl(next)
  return `${url}${url.includes("?") ? "&" : "?"}left=${SESSION_ENDED_REASON}`
}
