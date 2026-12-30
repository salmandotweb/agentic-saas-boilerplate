import { stdSerializers } from "pino"

import { loggerConfig } from "./logger.config.js"

/**
 * What pino's standard `err` serializer returns: the error's enumerable
 * properties plus `type`, `message` and `stack` with every `cause` folded in,
 * and the original, non-enumerable, as `raw`.
 */
interface SerializedError extends Record<string, unknown> {
  message?: unknown
  stack?: unknown
  raw?: unknown
}

/** A SQLSTATE: what marks a `pg` driver error. */
const SQLSTATE = /^[0-9A-Z]{5}$/

/**
 * How deep a serialized error's own properties are followed. Past it an
 * object is written as `TRUNCATED`, never as it is: whatever it holds was
 * never searched for a name.
 */
const MAX_DEPTH = 4

/** What an object past `MAX_DEPTH` is written as, as the web logger does. */
const TRUNCATED = "[truncated]"

/** How far down a `cause` chain a failed query is looked for. */
const MAX_CAUSES = 8

const CENSORED_PARAMS = `\nparams: ${loggerConfig.redactCensor}`

/**
 * The `err` serializer (`serializers.err` in `request-log.ts`), run on what
 * pino's own made of the error. It removes what the standard one copies from
 * an error's text and properties and a log line must not hold:
 *
 * - the values bound to a failed query. Drizzle's `DrizzleQueryError`
 *   writes them into its message (`params: …`), so into `message` and
 *   `stack`, and keeps them as `params`; they are whatever the statement
 *   carried — an audit event's `payload`, an address, a prompt. The SQL
 *   stays: its values are placeholders.
 * - a driver error's `detail`, which quotes the row it refused
 *   ("Failing row contains (…)", "Key (…)=(…) already exists").
 * - a property anywhere in it named like a credential or a prompt
 *   (`loggerConfig.redactNames`), which the redaction paths reach only one
 *   level down.
 *
 * An error nested anywhere inside it — an `HttpException`'s
 * `options.cause`, an error kept on a plain property — gets the same
 * treatment, and so does any other object, a class instance included, down
 * to `MAX_DEPTH`; deeper, an object is `[truncated]`.
 *
 * It copies what it changes: the error itself, still being thrown, is left
 * as it was. Handed an error rather than pino's serialization of one, it
 * serializes it first.
 */
export function serializeError(error: unknown): unknown {
  return scrubbed(error, 0)
}

/** `error`, serialized by pino's standard serializer if need be, then scrubbed. */
function scrubbed(error: unknown, depth: number): unknown {
  const serialized = error instanceof Error ? stdSerializers.err(error) : error
  if (!isSerialized(serialized)) return serialized
  const bound = boundValues(serialized.raw)
  for (const field of ["message", "stack"] as const) {
    const text = serialized[field]
    if (typeof text !== "string") continue
    serialized[field] = bound.reduce(
      (scrubbedText, values) =>
        scrubbedText.replaceAll(values, CENSORED_PARAMS),
      text
    )
  }
  if ("params" in serialized) serialized.params = loggerConfig.redactCensor
  if (isDriverError(serialized.raw) && "detail" in serialized) {
    serialized.detail = loggerConfig.redactCensor
  }
  for (const [name, value] of Object.entries(serialized)) {
    serialized[name] = censored(name, value, depth + 1)
  }
  return serialized
}

/**
 * `error` itself with the values bound to a failed query taken out of its
 * `message` and `stack`, for an error that outlives its log line. BullMQ
 * keeps a failed job's message as `failedReason` and its stack beside it for
 * as long as the failed job is kept, and the operator's failed-jobs command
 * prints both: a worker's writes bind a model's answer, a mail's address, an
 * audit payload. The class, the cause and every other property stay, so
 * whatever reads the error next still knows what it is. Anything that is not
 * a failed query, or wraps none, comes back untouched.
 */
export function withoutBoundValues<T>(error: T): T {
  if (!(error instanceof Error)) return error
  const bound = boundValues(error)
  if (bound.length === 0) return error
  for (const field of ["message", "stack"] as const) {
    const text = error[field]
    if (typeof text !== "string") continue
    error[field] = bound.reduce(
      (scrubbedText, values) =>
        scrubbedText.replaceAll(values, CENSORED_PARAMS),
      text
    )
  }
  return error
}

function isSerialized(value: unknown): value is SerializedError {
  return typeof value === "object" && value !== null && "raw" in value
}

/**
 * The text each failed query in the chain wrote after its SQL:
 * `DrizzleQueryError` builds its message as `Failed query: ${query}` then
 * `\nparams: ${params}`, so the same template finds it again exactly.
 */
function boundValues(error: unknown): string[] {
  const found: string[] = []
  let current = error
  for (let depth = 0; depth < MAX_CAUSES; depth++) {
    if (typeof current !== "object" || current === null) break
    const { params, query } = current as { params?: unknown; query?: unknown }
    if (typeof query === "string" && Array.isArray(params)) {
      found.push(`\nparams: ${String(params)}`)
    }
    current = (current as { cause?: unknown }).cause
  }
  return found
}

function isDriverError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === "string" && SQLSTATE.test(code)
}

const REDACTED_NAMES = new Set(
  loggerConfig.redactNames.map((name) => name.toLowerCase())
)

/**
 * `value` as it may be written under `name`, as a copy: censored when the
 * name is sensitive, scrubbed as an error when it is one, and otherwise
 * searched property by property down to `MAX_DEPTH`.
 */
function censored(name: string, value: unknown, depth: number): unknown {
  if (REDACTED_NAMES.has(name.toLowerCase())) return loggerConfig.redactCensor
  if (typeof value !== "object" || value === null) return value
  if (depth > MAX_DEPTH) return TRUNCATED
  if (value instanceof Error || isSerialized(value)) {
    return scrubbed(value, depth)
  }
  if (Array.isArray(value)) {
    return value.map((item) => censored("", item, depth + 1))
  }
  // A Date, a Buffer, a URL: written through their own `toJSON`, which
  // names nothing.
  if (typeof (value as { toJSON?: unknown }).toJSON === "function") {
    return value
  }
  // Any other object, a class instance too, is written as its own
  // enumerable properties, so those are what is searched.
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [
      key,
      censored(key, inner, depth + 1),
    ])
  )
}
