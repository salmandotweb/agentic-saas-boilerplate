import { isApiError } from "@/lib/api"

/**
 * How the emailed-link pages read a failed request. The API's problem
 * documents already carry a sentence for the reader; these helpers only
 * decide where on the card it goes.
 */

const OFFLINE = "We could not reach Acme. Check your connection and try again."

/** The sentence to show for a failure that belongs to no one field. */
export function problemDetail(error: unknown): string {
  return isApiError(error) ? error.message : OFFLINE
}

/** The request id a reader can quote to support, when the API sent one. */
export function problemReference(error: unknown): string | null {
  return isApiError(error) ? error.requestId : null
}

/** The message for `field` from a `422 validation_failed`, if it names it. */
export function fieldError(error: unknown, field: string): string | null {
  if (!isApiError(error, "validation_failed")) return null
  return error.errors.find((issue) => issue.path === field)?.message ?? null
}

/**
 * A failure that is not about one of `fields`, so it cannot sit under an
 * input and is announced above the action instead.
 */
export function formFailure(
  error: unknown,
  fields: readonly string[]
): string | null {
  if (!error) return null
  if (fields.some((field) => fieldError(error, field))) return null
  return problemDetail(error)
}

/**
 * The emailed link no longer works: its token is unknown, used or expired
 * (`404`), or too mangled to read (`422` on `token`). Either way the reader's
 * next step is a new link, not a retry.
 */
export function isDeadLink(error: unknown): boolean {
  return isApiError(error, "not_found") || fieldError(error, "token") !== null
}
