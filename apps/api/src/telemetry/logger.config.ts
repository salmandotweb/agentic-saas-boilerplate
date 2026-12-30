import { scrubUrl as scrubSharedUrl } from "@acme/shared/logging"
import type { Level } from "pino"

import type { Env } from "../config/env.js"

/**
 * Never written, whatever holds them (architecture 07 § Logging and
 * redaction). `prompt` and `payload` are this product's own: a prompt is
 * customer strategy, and a `payload` is whatever someone attached in a hurry.
 */
const SENSITIVE_NAMES = [
  "authorization",
  "cookie",
  "secret",
  "token",
  "password",
  "key",
  "apiKey",
  "api_key",
  "prompt",
  "payload",
] as const

/**
 * Logging settings. Config, not env: they do not differ between two
 * deployments of the same code, so the level is derived from `NODE_ENV` here
 * instead of through a new variable.
 */
export const loggerConfig = {
  /** `test` stays silent so specs do not write a log line per assertion. */
  levels: {
    development: "debug",
    test: "silent",
    production: "info",
  },
  /**
   * Never written, whatever holds them. `pino` matches these as paths, so
   * each sensitive name is listed both at the root and under one level of
   * nesting, which is as deep as a hand-written log object goes.
   */
  redactPaths: [
    "req.headers.authorization",
    "req.headers.cookie",
    'req.headers["x-api-key"]',
    'res.headers["set-cookie"]',
    ...sensitiveNamePaths(""),
    ...sensitiveNamePaths("*."),
  ],
  /**
   * The names we refuse to log, wherever they appear in a log object: the
   * paths above list each at the root and one level down, and the `err`
   * serializer (`error-serializer.ts`) looks for them at any depth of an
   * error.
   */
  redactNames: SENSITIVE_NAMES,
  redactCensor: "[redacted]",
  /**
   * Answered often enough by the platform probe to drown the stream. A
   * successful check logs below the production level; a failing one still
   * logs, because `customLogLevel` raises it first.
   */
  quietPaths: ["/api/v1/health"],
  /**
   * Query parameters the API censors on every path, beyond the shared
   * `SENSITIVE_QUERY_NAMES` (`token`, `access_token`, `secret`, `key`,
   * `password`, `signature`, …) that `scrubUrl` censors everywhere. The
   * shared module censors these two on an OAuth callback path only; the
   * API, wherever they arrive.
   */
  scrubbedQueryParams: ["code", "state"],
} as const

/** Each sensitive name as a pino redaction path under `prefix`. */
function sensitiveNamePaths(prefix: string): string[] {
  return SENSITIVE_NAMES.map((name) => `${prefix}${name}`)
}

export function logLevelFor(nodeEnv: Env["NODE_ENV"]): Level | "silent" {
  return loggerConfig.levels[nodeEnv]
}

export function isQuietPath(path: string): boolean {
  return loggerConfig.quietPaths.some(
    (quiet) => path === quiet || path.startsWith(`${quiet}?`)
  )
}

const API_SCRUBBED_QUERY = new Set<string>(loggerConfig.scrubbedQueryParams)

/**
 * The URL as it is safe to log. The whole URL goes through the shared
 * `scrubUrl`, the one the web app scrubs with too: it redacts a credential
 * carried in the path — the invitation token of `GET /invitations/:token`
 * and its `/accept` — every query value named in
 * `SENSITIVE_QUERY_NAMES`, whatever its case, and a path or URL nested in a
 * query value, such as `next=%2Finvite%2F<token>`. Then `code` and `state`
 * go on every path (`scrubbedQueryParams`). The query keeps its shape so a
 * request can still be recognised.
 */
export function scrubUrl(url: string): string {
  const scrubbed = scrubSharedUrl(url)
  const separator = scrubbed.indexOf("?")
  if (separator === -1) return scrubbed
  const query = scrubbed
    .slice(separator + 1)
    .split("&")
    .map((pair) => {
      const equals = pair.indexOf("=")
      const name = equals === -1 ? pair : pair.slice(0, equals)
      return API_SCRUBBED_QUERY.has(decoded(name).toLowerCase())
        ? `${name}=${loggerConfig.redactCensor}`
        : pair
    })
    .join("&")
  return `${scrubbed.slice(0, separator)}?${query}`
}

function decoded(name: string): string {
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}
