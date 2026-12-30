import type { AuthTokenKind } from "../../../database/schema/enums.js"
import { authConfig } from "../auth.config.js"
import { generateSecret, type SessionSecret } from "./session-token.js"

/**
 * Emailed single-use tokens (`auth_tokens`).
 *
 * Same storage rule as a session secret: the plaintext leaves once, in the
 * emailed link, and only its SHA-256 persists. What differs is the lifetime,
 * which is per kind and short for a reset because a reset link can take over
 * the account.
 */

/** The kinds of emailed token, one per `authConfig.tokenTtlHours` lifetime. */
export type EmailedTokenKind = keyof typeof authConfig.tokenTtlHours

export interface IssuedAuthToken extends SessionSecret {
  kind: EmailedTokenKind
  expiresAt: Date
}

export function authTokenExpiry(kind: EmailedTokenKind, now: Date): Date {
  return new Date(now.getTime() + authConfig.tokenTtlHours[kind] * 3_600_000)
}

export function issueAuthToken(
  kind: EmailedTokenKind,
  now: Date
): IssuedAuthToken {
  return {
    ...generateSecret(authConfig.tokenBytes),
    kind,
    expiresAt: authTokenExpiry(kind, now),
  }
}

/** Compile-time proof that every issued kind is a value of `auth_token_kind`. */
export const EMAILED_TOKEN_KINDS = Object.keys(
  authConfig.tokenTtlHours
) as EmailedTokenKind[] satisfies AuthTokenKind[]
