import { SESSION_ENDED_REASON } from "@/lib/session-ended"

/**
 * One query parameter as the page should see it: the first value when the
 * link repeats it, and `null` for a blank one, so `?token=` reads as no token.
 */
export function singleParam(
  value: string | string[] | undefined
): string | null {
  const first = Array.isArray(value) ? value[0] : value
  return first?.trim() ? first.trim() : null
}

/**
 * The line `/sign-in` opens with when the account sent the reader there
 * (`?left=`, `ACCOUNT_DELETED_ROUTE` and `SIGNED_OUT_EVERYWHERE_ROUTE` in
 * `lib/routes.ts`), or `null` for any other visit — the session gate's
 * included — and for a reason it does not know. `mark` is the reason the
 * account marked as it signed this browser out (`SIGNED_OUT_COOKIE`): the
 * query alone is a link anyone can send, so the line is said only when the
 * two agree.
 */
export function signedOutNotice(
  value: string | string[] | undefined,
  mark: string | null | undefined
): string | null {
  const reason = singleParam(value)
  if (!reason || reason !== mark) return null
  switch (reason) {
    case "deleted":
      return "Your account was deleted."
    case "everywhere":
      return "You were signed out on every browser."
    default:
      return null
  }
}

/** What `/sign-in` says to someone whose session ended while they worked. */
export const SESSION_ENDED_NOTICE =
  "Your session ended. Sign in to pick up where you left off."

/**
 * The line for a session that ended under its visitor (`?left=ended`,
 * `sessionEndedUrl`), or `null`. `endedSession` is whether the browser still
 * holds the cookie of a session the API refuses (`holdsEndedSession`): the
 * query alone is a link anyone can send, so the line is said only when the
 * cookie bears it out.
 */
export function sessionEndedNotice(
  value: string | string[] | undefined,
  endedSession: boolean
): string | null {
  return endedSession && singleParam(value) === SESSION_ENDED_REASON
    ? SESSION_ENDED_NOTICE
    : null
}
