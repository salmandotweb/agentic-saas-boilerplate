/** SQLSTATE codes the API translates into problem codes. */
export const PG_UNIQUE_VIOLATION = "23505"
export const PG_FOREIGN_KEY_VIOLATION = "23503"
export const PG_CHECK_VIOLATION = "23514"
/** Raised by the audit log's trigger when an immutable row is edited. */
export const PG_RESTRICT_VIOLATION = "23001"
export const PG_QUERY_CANCELED = "57014"
export const PG_CONNECTION_CLASS = "08"

export interface PgError {
  code: string
  /** The violated constraint, on an integrity error. */
  constraint?: string
}

const SQLSTATE = /^[0-9A-Z]{5}$/

/**
 * Finds the driver error behind whatever was thrown. Drizzle wraps `pg`
 * errors in `DrizzleQueryError` with the original as `cause`, so the SQLSTATE
 * lives one or more levels down. Node system errors (`ECONNREFUSED`) also
 * carry `code`, but never a five-character SQLSTATE.
 */
export function pgErrorOf(error: unknown, maxDepth = 5): PgError | undefined {
  let current: unknown = error
  for (let depth = 0; depth <= maxDepth; depth++) {
    if (typeof current !== "object" || current === null) return undefined
    const code = (current as { code?: unknown }).code
    if (typeof code === "string" && SQLSTATE.test(code)) {
      return current as PgError
    }
    current = (current as { cause?: unknown }).cause
  }
  return undefined
}

export function isUniqueViolation(error: unknown): boolean {
  return pgErrorOf(error)?.code === PG_UNIQUE_VIOLATION
}

export function isForeignKeyViolation(error: unknown): boolean {
  return pgErrorOf(error)?.code === PG_FOREIGN_KEY_VIOLATION
}
