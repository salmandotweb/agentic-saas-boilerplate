import {
  BROWSER_MARKER_HEADER,
  BROWSER_MARKER_VALUE,
} from "@acme/shared/constants/app"
import type { Request } from "express"

/** Methods that cannot change state, so they need no CSRF check. */
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"])

export function isSafeMethod(method: string): boolean {
  return SAFE_METHODS.has(method.toUpperCase())
}

/**
 * The first half of the CSRF rule for cookie-authenticated writes
 * (architecture 07): the browser must have sent an `Origin` we allow.
 *
 * A cross-site form post carries the attacking site's `Origin` (or none at
 * all for some legacy clients, which is why an absent header fails too).
 */
export function hasAllowedOrigin(
  request: Request,
  allowedOrigins: readonly string[]
): boolean {
  const origin = request.header("Origin")
  if (!origin) return false
  return allowedOrigins.includes(origin)
}

/**
 * The second half: `X-Requested-With: acme-web`, which `apps/web`'s
 * `api()` sends on every request. A form on another site cannot set a custom
 * header without a preflight, and a preflight against our CORS policy fails,
 * so this is a second lock rather than a repeat of the first.
 */
export function hasBrowserMarker(request: Request): boolean {
  return request.header(BROWSER_MARKER_HEADER) === BROWSER_MARKER_VALUE
}
