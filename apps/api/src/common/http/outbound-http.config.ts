/**
 * Limits for the one outbound client (architecture 07 § Outbound requests).
 * The same in every deployment of this code, so config rather than env. The
 * refused address ranges are in `address-policy.ts`: RFCs and the cloud
 * metadata address fix them, not a deployment, so they are code and not a
 * knob.
 */
export const outboundHttpConfig = {
  /**
   * Resolving the name, opening the socket and, for `https:`, finishing the
   * TLS handshake, together. A peer that cannot be reached in this long is
   * treated as down rather than waited on.
   */
  connectTimeoutMs: 3_000,
  /** The whole call, headers and body. A caller may ask for less, never more. */
  totalTimeoutMs: 10_000,
  /** Provider streams may take longer than ordinary buffered requests. */
  streamTotalTimeoutMs: 120_000,
  /**
   * The absolute whole-stream ceiling, including DNS and paused consumers.
   * Ten minutes, the request timeout Anthropic's own SDKs default to: a
   * model that thinks before it answers spends minutes on a long reply, and
   * one at the 32,000-token output cap finishes inside this at 54 tokens a
   * second or faster. The silence a stream may keep is bounded separately
   * and far lower (`AI_PROVIDER_TIMEOUT_MS`), so a dead stream still fails
   * in two minutes, not ten.
   */
  streamMaxTimeoutMs: 600_000,
  /** Clamp a peer's Retry-After so it cannot suspend work indefinitely. */
  maxRetryAfterMs: 86_400_000,
  /** A response larger than this is refused, not truncated. */
  maxResponseBytes: 1024 * 1024,
  /**
   * The same for a stream, which is read as it arrives and never held whole,
   * so it may be longer. A model's reply arrives as events whose framing
   * outweighs their text: by the vendors' documented shapes an OpenAI text
   * delta is about 270 bytes and a Claude one about 125 before any text,
   * neither vendor says how many tokens one carries, and OpenAI sends the
   * finished text four more times as the stream closes. At 512 bytes a
   * token this holds a reply of 32,000 tokens, the most a caller asks for
   * (`aiConfig.maxOutputTokens`, `chatConfig.maxOutputTokens`), were every
   * delta a single token; their specs fail when either cap outgrows it
   * (`MAX_STREAMED_OUTPUT_TOKENS`). One megabyte, the cap a buffered answer
   * keeps, held about 4,000 such deltas.
   */
  streamMaxResponseBytes: 16 * 1024 * 1024,
  /** A request body larger than this is refused before a socket is opened. */
  maxRequestBytes: 256 * 1024,
  /** Bytes of a failed response kept on the error, for its caller to read. */
  maxErrorBodyBytes: 1_024,
  /**
   * Statuses a later attempt may resolve. Every other `4xx` is the caller's
   * own request, and retrying it only spends the attempt budget; a `5xx` is
   * retryable without being listed.
   */
  retryableStatuses: [408, 429] as readonly number[],
  /**
   * Consecutive retryable failures (a timeout, a reset, a `5xx`, a `408` or
   * a `429`) after which a host's circuit opens: its calls then fail at once,
   * so a host that is down holds no worker for its timeouts.
   */
  circuitFailureThreshold: 5,
  /** How long an open circuit refuses before one trial call is let through. */
  circuitOpenMs: 30_000,
} as const

/** The limits `OutboundHttp` applies; the test seam may lower them. */
export type OutboundLimits = {
  [Key in Exclude<keyof typeof outboundHttpConfig, "retryableStatuses">]: number
}
