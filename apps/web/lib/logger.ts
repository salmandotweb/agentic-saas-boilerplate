import "server-only"

/**
 * Server-side structured logging for the web app.
 *
 * Writes the same JSON line the API writes through pino — `level`, `ts`,
 * `service`, then `request_id` and whatever the call site adds — so one search
 * across both services returns one request's whole story.
 *
 * Hand-written rather than pino: the web app only ever logs from the server, a
 * handful of lines at a time, and this keeps pino and its transports out of the
 * Next.js server bundle.
 */
const SERVICE = "web"
const REDACTED = "[redacted]"
const MAX_DEPTH = 4

/**
 * Field names that never reach a log line, matched case-insensitively and at
 * any depth: the API's list (architecture 07 § Logging and redaction), plus
 * `set-cookie`.
 */
const SENSITIVE = new Set([
  "api_key",
  "apikey",
  "authorization",
  "cookie",
  "key",
  "password",
  "payload",
  "prompt",
  "secret",
  "set-cookie",
  "token",
])

export type LogFields = Record<string, unknown>

export const log = {
  info: (message: string, fields?: LogFields) => write("info", message, fields),
  warn: (message: string, fields?: LogFields) => write("warn", message, fields),
  error: (message: string, fields?: LogFields) =>
    write("error", message, fields),
}

function write(level: string, message: string, fields?: LogFields): void {
  const line = {
    level,
    ts: new Date().toISOString(),
    service: SERVICE,
    ...(fields ? (clean(fields, 0) as LogFields) : {}),
    msg: message,
  }
  // `console`, not `process.stdout`: this also runs in the Edge runtime, where
  // the Node streams do not exist. Next.js passes both straight through to the
  // container's stdout and stderr.
  const serialised = stringify(line)
  if (serialised === null) {
    console.error(unserialisable())
    return
  }
  if (level === "error") console.error(serialised)
  else console.log(serialised)
}

/** Mirrors pino's `err` serialiser, so both services read the same way. */
export function errorFields(error: unknown): LogFields {
  if (!(error instanceof Error)) {
    return { err: { type: "unknown", message: String(error) } }
  }
  const digest = "digest" in error ? String(error.digest) : undefined
  return {
    err: {
      type: error.name,
      message: error.message,
      stack: error.stack,
      ...(error.cause instanceof Error ? { cause: error.cause.message } : {}),
    },
    // Next.js shows this reference on the error boundary; it is what a user
    // reports, and the only way back from their screenshot to this line.
    ...(digest ? { digest } : {}),
    ...apiFields(error),
  }
}

/**
 * An `ApiError` (`lib/api.ts`) names the API's own line: its status, its
 * problem code and the request id the API logged it under. Read by shape, so
 * this module stays free of the API client.
 */
function apiFields(error: Error): LogFields {
  if (error.name !== "ApiError") return {}
  const { status, code, requestId } = error as Error & {
    status?: unknown
    code?: unknown
    requestId?: unknown
  }
  return { api: { status, code, request_id: requestId ?? null } }
}

function clean(value: unknown, depth: number): unknown {
  if (value === null || typeof value !== "object") return value
  if (depth >= MAX_DEPTH) return "[truncated]"
  if (Array.isArray(value)) return value.map((item) => clean(item, depth + 1))
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([name, nested]) => [
      name,
      SENSITIVE.has(name.toLowerCase()) ? REDACTED : clean(nested, depth + 1),
    ])
  )
}

/** A log line must never be the reason a request fails. */
function stringify(line: unknown): string | null {
  try {
    return JSON.stringify(line) ?? null
  } catch {
    return null
  }
}

/** Reported on stderr whatever the level: a line lost this way is a bug. */
function unserialisable(): string {
  return JSON.stringify({
    level: "error",
    ts: new Date().toISOString(),
    service: SERVICE,
    msg: "log line could not be serialised",
  })
}
