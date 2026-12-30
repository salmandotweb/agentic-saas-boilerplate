import { workspacesConfig } from "../workspaces.config.js"

/**
 * Invitations as pure data (scope 02): where the emailed link
 * points, how the landing page shows the invited address, and when a link
 * stops working. The state is `invitationState()` from
 * `@acme/shared/constants/derived-state` — derived from `accepted_at`,
 * `revoked_at` and `expires_at`, never stored.
 */

/** The web route an invitation link opens: ADR-006's `/invite/:token`. */
export const INVITATION_LANDING_PATH = "/invite"

/**
 * A token we could have issued: `generateSecret()` writes base64url, and
 * the bounds leave room to change `invitationSecretBytes`. Anything else is a
 * dead link, answered without a database read.
 */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{16,256}$/

/**
 * The accept link the `workspace-invitation` mail carries: the web origin
 * (`APP_URL`) plus the landing route. The token is the path's last segment,
 * which is why the web and the API both scrub it from their log lines.
 */
export function invitationUrl(appUrl: string, token: string): string {
  const origin = appUrl.replace(/\/+$/, "")
  return `${origin}${INVITATION_LANDING_PATH}/${encodeURIComponent(token)}`
}

/**
 * `s•••@example.com`: enough for the owner of the address to recognise it
 * on the landing page, and nothing more for anyone else the link reached.
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@")
  const local = at === -1 ? email : email.slice(0, at)
  const head = local.slice(0, 1) || "•"
  return at === -1 ? `${head}•••` : `${head}•••@${email.slice(at + 1)}`
}

/** When a link issued at `now` stops working: `invitationTtlDays` later. */
export function invitationExpiry(now: Date): Date {
  return new Date(
    now.getTime() + workspacesConfig.invitationTtlDays * 86_400_000
  )
}

export function isInvitationToken(value: string): boolean {
  return TOKEN_SHAPE.test(value)
}

/** The invitation's own rule: the same address, compared case-insensitively. */
export function isSameAddress(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase()
}
