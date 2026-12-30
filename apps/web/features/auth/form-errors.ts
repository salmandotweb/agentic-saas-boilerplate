import type { z } from "zod"

import { isApiError } from "@/lib/api"
import { rateLimited } from "@/lib/rate-limited"

import { fieldError, problemDetail } from "./problem"

/** One sentence per field, for the fields that have something to say. */
export type FieldErrors<Field extends string> = Partial<Record<Field, string>>

/**
 * Checks a form against the same shared schema the API binds, so what the
 * browser refuses before a request is what the API would refuse after one.
 * Returns the first message for each field, or `null` when the form is valid.
 */
export function schemaErrors<Field extends string>(
  schema: z.ZodType,
  value: Record<Field, unknown>
): FieldErrors<Field> | null {
  const result = schema.safeParse(value)
  if (result.success) return null
  const errors: FieldErrors<Field> = {}
  for (const issue of result.error.issues) {
    const field = issue.path[0]
    if (typeof field !== "string" || !(field in value)) continue
    errors[field as Field] ??= issue.message
  }
  return errors
}

/** The `422` messages the API put on `fields`, by field. */
export function serverFieldErrors<Field extends string>(
  error: unknown,
  fields: readonly Field[]
): FieldErrors<Field> {
  const errors: FieldErrors<Field> = {}
  for (const field of fields) {
    const message = fieldError(error, field)
    if (message) errors[field] = message
  }
  return errors
}

/**
 * The one sentence for a failed sign-in. A wrong password and an address with
 * no account are the same `401` from the API (scope 01), and the page must
 * not tell them apart either, so the sentence is the page's own rather than
 * whatever detail the response carried.
 */
export const SIGN_IN_REFUSED =
  "That email and password do not match an account."

/** What goes above the sign-in form, if anything. */
export function signInFailure(error: unknown): string | null {
  if (!error) return null
  if (isApiError(error, "unauthenticated")) return SIGN_IN_REFUSED
  if (isApiError(error, "rate_limited")) return rateLimited(error)
  if (serverHasFieldErrors(error, ["email", "password"])) return null
  return problemDetail(error)
}

/**
 * What goes above the sign-up form. An address that already has an account
 * (`409`) is about the email field, so it is shown there instead.
 */
export function signUpFailure(error: unknown): string | null {
  if (!error) return null
  if (isApiError(error, "conflict")) return null
  if (isApiError(error, "rate_limited")) return rateLimited(error)
  if (serverHasFieldErrors(error, ["name", "email", "password"])) return null
  return problemDetail(error)
}

/** The sign-up refusals that belong under a field. */
export function signUpFieldErrors(
  error: unknown
): FieldErrors<"name" | "email" | "password"> {
  const errors = serverFieldErrors(error, ["name", "email", "password"])
  if (isApiError(error, "conflict")) errors.email ??= error.message
  return errors
}

function serverHasFieldErrors(
  error: unknown,
  fields: readonly string[]
): boolean {
  return fields.some((field) => fieldError(error, field) !== null)
}

/** The wait a `429` names, for a form that says the refusal in place. */
export { rateLimited }
