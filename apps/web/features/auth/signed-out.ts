import { AUTH_ROUTES } from "@/lib/routes"

/**
 * Why the account itself just signed this browser out, marked for `/sign-in`
 * alone and for a minute: `ACCOUNT_DELETED_ROUTE` and
 * `SIGNED_OUT_EVERYWHERE_ROUTE` carry the reason in `?left=` too, and the
 * card says it only when the two agree. A link from anywhere else can set
 * the query but not this cookie, so it cannot make the card tell someone
 * their account was deleted. Not a secret, so readable by the page's script,
 * which clears it once the card has said it.
 */
export const SIGNED_OUT_COOKIE = "acme_left"

export type SignedOutReason = "deleted" | "everywhere"

/** How long the mark waits for `/sign-in` to open, in seconds. */
const SIGNED_OUT_MARK_SECONDS = 60

function writeMark(value: string, maxAge: number): void {
  document.cookie = `${SIGNED_OUT_COOKIE}=${value}; Max-Age=${maxAge}; Path=${AUTH_ROUTES.signIn}; SameSite=Strict`
}

/** Marks why this browser is on its way to `/sign-in`, just before it goes. */
export function markSignedOut(reason: SignedOutReason): void {
  writeMark(reason, SIGNED_OUT_MARK_SECONDS)
}

/** Forgets the mark once the card has said it, so a reload says nothing. */
export function clearSignedOut(): void {
  writeMark("", 0)
}
