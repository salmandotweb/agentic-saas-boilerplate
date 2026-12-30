import { authConfig } from "../auth.config.js"

/**
 * The sign-in lockout (scope 01 § Rate limiting and lockout): failed sign-ins
 * are counted per address in `login_attempts`, and past
 * `authConfig.loginAttempts.limit` of them inside the window the route
 * refuses — `429 rate_limited`, whatever the password — until the oldest
 * leaves the window. Pure, so the arithmetic is tested without a clock.
 *
 * It is keyed by the address as typed, not by an account, so an address with
 * no account locks out exactly as one with an account does and the refusal
 * says nothing about which it is.
 */

const WINDOW_MS = authConfig.loginAttempts.windowMinutes * 60_000

/** Where the window that ends at `now` starts: a failure at or before it has left. */
export function loginWindowStart(now: Date): Date {
  return new Date(now.getTime() - WINDOW_MS)
}

/**
 * Whether an address whose in-window failures happened at `failures` may be
 * checked once more: while fewer than the limit are held.
 */
export function mayAttemptSignIn(failures: readonly Date[]): boolean {
  return failures.length < authConfig.loginAttempts.limit
}

/**
 * Seconds until a locked-out address may try again, for `Retry-After`: until
 * enough of its oldest failures have left the window to bring it under the
 * limit. `failures` is oldest first. At least one second.
 */
export function lockoutRetryAfter(
  failures: readonly Date[],
  now: Date
): number {
  const excess = failures.length - authConfig.loginAttempts.limit
  const freeing = failures[Math.max(0, excess)]
  if (!freeing) return 1
  const leavesAt = freeing.getTime() + WINDOW_MS
  return Math.max(1, Math.ceil((leavesAt - now.getTime()) / 1000))
}

/**
 * The refusal's sentence: the wait in whole minutes, which is how a person
 * reads a fifteen-minute window. It says the same for every address.
 */
export function lockoutDetail(retryAfterSeconds: number): string {
  const minutes = Math.ceil(retryAfterSeconds / 60)
  return `Too many failed sign-ins for this address. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`
}
