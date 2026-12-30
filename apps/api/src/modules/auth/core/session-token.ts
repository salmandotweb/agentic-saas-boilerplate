import { createHash, randomBytes, timingSafeEqual } from "node:crypto"

import { authConfig } from "../auth.config.js"

/**
 * Session secrets.
 *
 * The cookie carries a random secret; the database stores only its SHA-256.
 * A dump of `sessions` therefore cannot be replayed as a login. SHA-256 is
 * the right primitive here and argon2 is not: the secret is already 256 bits
 * of entropy, so there is nothing for a slow hash to defend against, and the
 * lookup runs on every authenticated request.
 */

export interface SessionSecret {
  /** Goes in the cookie. Never stored. */
  secret: string
  /** Goes in `sessions.secret_hash`. Never leaves the server. */
  hash: string
}

/**
 * Any opaque bearer secret we hand out: a session cookie, an invitation
 * link. Same shape, same storage rule — the plaintext leaves once and the
 * digest is what persists.
 */
export function generateSecret(bytes: number): SessionSecret {
  const secret = randomBytes(bytes).toString("base64url")
  return { secret, hash: hashSecret(secret) }
}

export function generateSessionSecret(): SessionSecret {
  return generateSecret(authConfig.sessionSecretBytes)
}

export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex")
}

/** Constant-time compare for two hex digests of the same length. */
export function secretMatches(hash: string, candidateSecret: string): boolean {
  const candidate = hashSecret(candidateSecret)
  if (candidate.length !== hash.length) return false
  return timingSafeEqual(Buffer.from(candidate), Buffer.from(hash))
}

export interface SessionWindow {
  expiresAt: Date
  lastSeenAt: Date
}

/** Whether a live session is due a `last_seen_at` write. */
export function shouldTouch(lastSeenAt: Date, now: Date): boolean {
  return (
    now.getTime() - lastSeenAt.getTime() >
    authConfig.sessionTouchIntervalMinutes * 60_000
  )
}

/**
 * Whether the sliding window should be pushed out. Renewing on every request
 * would make the expiry column a hot write; renewing only once the session
 * is older than `sessionRenewAfterDays` keeps it cheap while still meaning
 * an active user is never signed out mid-session.
 */
export function shouldRenew(expiresAt: Date, now: Date): boolean {
  const ttlMs = authConfig.sessionTtlDays * 86_400_000
  const renewAfterMs = authConfig.sessionRenewAfterDays * 86_400_000
  const ageMs = ttlMs - (expiresAt.getTime() - now.getTime())
  return ageMs > renewAfterMs
}

export function nextExpiry(now: Date): Date {
  return new Date(now.getTime() + authConfig.sessionTtlDays * 86_400_000)
}

export function isExpired(expiresAt: Date, now: Date): boolean {
  return expiresAt.getTime() <= now.getTime()
}
