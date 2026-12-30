import { createHash } from "node:crypto"

import { apiConfig } from "../api.config.js"

/** 1 to `idempotencyKeyMaxLength` visible ASCII characters: no space, no control. */
const KEY_PATTERN = new RegExp(
  `^[\\x21-\\x7e]{1,${apiConfig.idempotencyKeyMaxLength}}$`
)

/**
 * Why `key` cannot be an `Idempotency-Key`, as a sentence for the problem
 * body, or null when it can. A key is the client's own opaque string — the
 * web sends 32 random hex characters — so only its size and its alphabet are
 * checked: two headers of the same name arrive joined by ", ", and fail here.
 */
export function idempotencyKeyFault(key: string): string | null {
  return KEY_PATTERN.test(key)
    ? null
    : `Use 1 to ${apiConfig.idempotencyKeyMaxLength} visible characters, with no spaces, for the Idempotency-Key.`
}

/** What one request was, for `requestHash`. */
export interface RequestFingerprint {
  /** Who sent it: `user:<uuid>` for a session (the only credential today). */
  actor: string
  method: string
  /** The path as requested, query string included. */
  path: string
  /** The parsed JSON body, or undefined when there was none. */
  body: unknown
}

/**
 * SHA-256, hex, over the caller, the method, the path and the SHA-256 of the
 * body (architecture 04 § Idempotency). The key is not part of it: the hash
 * is what the key is compared against, so the same key on another route,
 * with another body or from another Member is `idempotency_mismatch` rather
 * than someone else's answer. The body is hashed in a canonical form — keys
 * sorted at every depth — so a retry that serialises the same object in
 * another order is the same request.
 */
export function requestHash(request: RequestFingerprint): string {
  const body = request.body === undefined ? "" : canonicalJson(request.body)
  return sha256(
    [
      request.actor,
      request.method.toUpperCase(),
      request.path,
      sha256(body),
    ].join("\n")
  )
}

/** JSON with every object's keys sorted and `undefined` members dropped. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item ?? null)).join(",")}]`
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>
    const members = Object.keys(record)
      .filter((name) => record[name] !== undefined)
      .sort()
      .map((name) => `${JSON.stringify(name)}:${canonicalJson(record[name])}`)
    return `{${members.join(",")}}`
  }
  return JSON.stringify(value) ?? "null"
}

/** When a key stored at `now` stops being replayed. */
export function idempotencyKeyExpiry(now: Date): Date {
  return new Date(now.getTime() + apiConfig.idempotencyKeyTtlHours * 3_600_000)
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex")
}
