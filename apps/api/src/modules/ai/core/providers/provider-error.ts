export type ProviderErrorCode =
  | "unavailable"
  | "aborted"
  | "timeout"
  | "rate_limited"
  | "authentication"
  | "invalid_request"
  | "context_too_large"
  | "transport"
  | "invalid_response"

/** A safe boundary error: vendor messages, bodies and abort reasons never escape. */
export class ProviderError extends Error {
  readonly status: number | undefined
  readonly retryAfterMs: number | undefined

  constructor(
    readonly code: ProviderErrorCode,
    readonly retryable: boolean,
    details: { status?: number; retryAfterMs?: number } = {}
  ) {
    super(`Model provider ${code.replaceAll("_", " ")}.`)
    this.name = "ProviderError"
    this.status = details.status
    this.retryAfterMs = details.retryAfterMs
  }
}

export function providerError(
  error: unknown,
  signal: AbortSignal
): ProviderError {
  if (signal.aborted) return new ProviderError("aborted", false)
  if (error instanceof ProviderError) return error
  const details = error && typeof error === "object" ? error : {}
  if ("aborted" in details && details.aborted === true)
    return new ProviderError("aborted", false)
  if ("timedOut" in details && details.timedOut === true)
    return new ProviderError("timeout", true)
  const status =
    "status" in details && typeof details.status === "number"
      ? details.status
      : undefined
  const retryAfterMs =
    "retryAfterMs" in details && typeof details.retryAfterMs === "number"
      ? details.retryAfterMs
      : undefined
  const extra = {
    ...(status === undefined ? {} : { status }),
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
  }
  if (status === 401 || status === 403)
    return new ProviderError("authentication", false, extra)
  if (status === 429) return new ProviderError("rate_limited", true, extra)
  if (status !== undefined && status >= 400 && status < 500 && status !== 408)
    return new ProviderError("invalid_request", false, extra)
  const retryable =
    "retryable" in details && typeof details.retryable === "boolean"
      ? details.retryable
      : true
  return new ProviderError("transport", retryable, extra)
}
