import { hash, verify } from "@node-rs/argon2"

import { authConfig } from "../auth.config.js"

/**
 * Password hashing. Argon2id with the parameters in `auth.config.ts`, which
 * are config rather than env: they do not vary between two deployments of
 * the same code, and changing them is a code change with a rehash path.
 *
 * `@node-rs/argon2` is a native binding, so this file is the only place that
 * touches it — swapping implementations means editing here and nowhere else.
 */

const OPTIONS = {
  memoryCost: authConfig.argon2.memoryCost,
  timeCost: authConfig.argon2.timeCost,
  parallelism: authConfig.argon2.parallelism,
  outputLen: authConfig.argon2.outputLength,
}

export async function hashPassword(plain: string): Promise<string> {
  return hash(plain, OPTIONS)
}

/**
 * Verifies a password. Returns false rather than throwing on a malformed
 * digest: a corrupt row must read as "wrong password", never as a 500 that
 * tells an attacker the account exists.
 */
export async function verifyPassword(
  digest: string,
  plain: string
): Promise<boolean> {
  try {
    return await verify(digest, plain, OPTIONS)
  } catch {
    return false
  }
}

export type PasswordProblem =
  "too_short" | "too_long" | "too_common" | "contains_email"

/**
 * The rules, in one place, so the web app and the API agree. Deliberately
 * short: length beats composition rules, and a blocklist of the handful of
 * passwords that show up in every breach corpus beats both.
 */
const COMMON = new Set([
  "password",
  "password1",
  "12345678",
  "123456789",
  "qwertyui",
  "letmein1",
  "changeme",
  "iloveyou",
  "admin123",
])

export function checkPassword(
  plain: string,
  email?: string
): PasswordProblem | null {
  if (plain.length < authConfig.password.minLength) return "too_short"
  if (plain.length > authConfig.password.maxLength) return "too_long"

  const lowered = plain.toLowerCase()
  if (COMMON.has(lowered)) return "too_common"

  const localPart = email?.split("@")[0]?.toLowerCase()
  if (localPart && localPart.length >= 3 && lowered.includes(localPart)) {
    return "contains_email"
  }
  return null
}

export const PASSWORD_PROBLEM_MESSAGE: Record<PasswordProblem, string> = {
  too_short: `Use at least ${authConfig.password.minLength} characters.`,
  too_long: `Use at most ${authConfig.password.maxLength} characters.`,
  too_common: "That password appears in every breach list. Pick another.",
  contains_email: "Do not put your email address in your password.",
}
