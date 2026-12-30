import { type ApiError, isApiError } from "@/lib/api"

/**
 * What a boundary shows of a failure (scope 08 § Loading and error): the
 * reference a reader quotes to support, and — for a `403 forbidden` — the
 * API's own sentence, which names the role the action needs (`AccessGuard`:
 * "Only admins and the owner can do this. You're a viewer."). Plain data,
 * so a Server Component can hand it to a client panel.
 */
export type Failure = {
  /**
   * The API's request id when the API answered, else Next's `digest`, which
   * `instrumentation.ts` logs; null when neither exists.
   */
  reference: string | null
  /** The refusal's sentence for a `403 forbidden`; null for anything else. */
  refusal: string | null
}

/** Opens a digest that carries a refusal (`carryRefusal`), not a hash. */
const REFUSAL_DIGEST = "ACME_REFUSAL;"

/**
 * A `403 forbidden` a Server Component's read met, made to reach its
 * boundary whole. Next hands a server error to `error.tsx` stripped to its
 * `digest`, but keeps a digest the error already carries, so the refusal's
 * reference and sentence ride in it and `failureOf` reads them back: the
 * boundary names the role, as it does for a refusal the browser caught.
 * `withSession` stamps every one its reads meet. The error stays the
 * `ApiError` it was, so a server-side reader (`readPanel`) sees no change.
 */
export function carryRefusal(error: ApiError): ApiError & { digest: string } {
  // An answer with no request id still gets a reference to quote, and the
  // server's error line logs the digest that holds it.
  const reference = error.requestId ?? crypto.randomUUID()
  return Object.assign(error, {
    digest: `${REFUSAL_DIGEST}${encodeURIComponent(reference)};${encodeURIComponent(error.message)}`,
  })
}

/** The refusal a digest carries, or null for any other digest. */
function carriedRefusal(digest: string): Failure | null {
  if (!digest.startsWith(REFUSAL_DIGEST)) return null
  const [reference, refusal, ...rest] = digest
    .slice(REFUSAL_DIGEST.length)
    .split(";")
  if (!reference || !refusal || rest.length > 0) return null
  try {
    return {
      reference: decodeURIComponent(reference),
      refusal: decodeURIComponent(refusal),
    }
  } catch {
    return null
  }
}

/**
 * Reads a thrown value as a `Failure`. An `ApiError` carries the request id
 * the API logged its line under; an error a Server Component threw reaches a
 * boundary stripped to a `digest`, which is its reference instead — or, for
 * a refusal `withSession` met, the reference and the sentence it carries.
 */
export function failureOf(error: unknown): Failure {
  const digest =
    typeof error === "object" &&
    error !== null &&
    "digest" in error &&
    typeof error.digest === "string"
      ? error.digest
      : null
  const carried = digest === null ? null : carriedRefusal(digest)
  if (carried) return carried
  return {
    reference: (isApiError(error) ? error.requestId : null) ?? digest,
    refusal: isApiError(error, "forbidden") ? error.message : null,
  }
}
