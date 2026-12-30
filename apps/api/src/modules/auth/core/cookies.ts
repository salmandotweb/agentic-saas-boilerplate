import type { CookieOptions } from "express"

/**
 * Session cookie attributes, kept pure so they can be asserted rather than
 * inspected in a running server.
 */

export interface CookieSettings {
  /** `SESSION_COOKIE_DOMAIN`; omitted on localhost so the ports share it. */
  domain: string | undefined
  /** `Secure` whenever the API is served over https. */
  secure: boolean
}

export function cookieSettingsFor(
  apiUrl: string,
  domain: string | undefined
): CookieSettings {
  return { domain, secure: new URL(apiUrl).protocol === "https:" }
}

/**
 * `SameSite=Lax` rather than `Strict`: the OAuth callback and the invitation
 * link are both top-level cross-site navigations that must arrive
 * authenticated. Cookie writes are additionally protected by the `Origin`
 * check in the access guard.
 *
 * `maxAgeSeconds` omitted means a session cookie, which is what clearing
 * uses — the attributes must match the ones that set it or the browser keeps
 * the old cookie.
 */
export function cookieOptions(
  settings: CookieSettings,
  maxAgeSeconds?: number
): CookieOptions {
  return {
    httpOnly: true,
    secure: settings.secure,
    sameSite: "lax",
    path: "/",
    ...(settings.domain ? { domain: settings.domain } : {}),
    ...(maxAgeSeconds !== undefined ? { maxAge: maxAgeSeconds * 1000 } : {}),
  }
}
