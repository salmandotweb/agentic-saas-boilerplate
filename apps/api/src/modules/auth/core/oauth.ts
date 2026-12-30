import { createHash, randomBytes } from "node:crypto"
import { oauthCallbackSchema } from "@acme/shared/schemas"

/** OAuth responses may add fields; RFC 6749 requires clients to ignore them. */
export function oauthCallbackParameters(query: unknown): unknown {
  if (query === null || typeof query !== "object" || Array.isArray(query))
    return query
  return Object.fromEntries(
    Object.entries(query).filter(([key]) =>
      Object.hasOwn(oauthCallbackSchema.shape, key)
    )
  )
}

export function newOAuthChallenge() {
  const state = randomBytes(32).toString("base64url")
  const verifier = randomBytes(32).toString("base64url")
  return {
    state,
    verifier,
    challenge: createHash("sha256").update(verifier).digest("base64url"),
  }
}

export function safeOAuthNext(next: string | undefined): string | null {
  if (
    !next ||
    !next.startsWith("/") ||
    next.startsWith("//") ||
    next.includes("\\") ||
    [...next].some((character) => character.charCodeAt(0) <= 32)
  )
    return null
  try {
    const parsed = new URL(next, "https://acme.invalid")
    return parsed.origin === "https://acme.invalid"
      ? `${parsed.pathname}${parsed.search}${parsed.hash}`
      : null
  } catch {
    return null
  }
}
