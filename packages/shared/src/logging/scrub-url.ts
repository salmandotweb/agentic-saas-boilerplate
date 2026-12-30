/**
 * Keeping credentials out of log lines. Shared because the same URLs reach
 * both services: the web app follows the one-time links that the API issues,
 * and `apps/api`'s pino logger scrubs every request line through here.
 *
 * Browser-safe: no Node imports, and no `URL`/`URLSearchParams`, because a
 * request line is often a path rather than an absolute URL and parsing one
 * must never throw on a malformed value.
 */
const REDACTED = "[redacted]"

/**
 * Path prefixes whose remaining segments are a single-use credential. OAuth
 * is absent on purpose: its provider segment is worth keeping and its
 * credential travels in the query string, which is scrubbed separately.
 *
 * `/api/v1/invitations` covers both routes, `GET /invitations/:token`
 * and `POST /invitations/:token/accept`: the token is the first segment, so
 * everything after the prefix goes. The method on the same line still tells
 * the two apart. The admin routes are under `/workspaces/:workspaceId/` and
 * keep their ids. `/invite` is the web's landing page for the same link
 * (ADR-006), whose token is the page path's last segment.
 */
const CREDENTIAL_PATHS = ["/api/v1/invitations", "/invite"] as const

/**
 * Query parameter names that are a credential wherever they appear. Exported
 * so the API's pino redaction works from this one list rather than keeping a
 * second copy that drifts (architecture 07 § Logging and redaction).
 */
export const SENSITIVE_QUERY_NAMES = [
  "access_token",
  "api_key",
  "apikey",
  "client_secret",
  "key",
  "password",
  "refresh_token",
  "secret",
  "signature",
  "token",
] as const

/**
 * Names that are a credential only on an OAuth callback. `code` and `state`
 * are the authorization code and the CSRF nonce there, but `?state=pending`
 * is the state filter every list endpoint takes (registry § HTTP names), and
 * it is most of why a list request's log line is read. Redacting it
 * everywhere would blind the logs to the thing they are read for.
 */
export const CALLBACK_QUERY_NAMES = ["code", "state"] as const

const SENSITIVE_QUERY = new Set<string>(SENSITIVE_QUERY_NAMES)
const CALLBACK_QUERY = new Set<string>(CALLBACK_QUERY_NAMES)

/** `…/callback` — where a provider hands back a code and the state nonce. */
const CALLBACK_PATH = /\/callback\/?$/

/** `scheme://user:pass@host` — the userinfo is a credential in plain sight. */
const USERINFO = /^([a-z][a-z0-9+.-]*:\/\/)[^/?#@]*@/i

/** `scheme://authority` — kept as it is, so the path after it can be checked. */
const ORIGIN = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i

/** The censor as `encodeURIComponent` writes it, turned back for reading. */
const ENCODED_REDACTED = encodeURIComponent(REDACTED)

/**
 * Makes a request URL safe to log. An invitation link carries its credential
 * in the path; an email verification or password reset link and an OAuth
 * callback carry it in the query; a connection string carries it in the
 * userinfo. A query value that is itself a path or a URL — the web's
 * `/sign-in?next=%2Finvite%2F<token>` — carries whatever its own path does,
 * so it is scrubbed as a URL too. Everything else is kept, because the path
 * and its filters are most of what a log line is read for — which is why
 * `code` and `state` are redacted on a callback path and left alone on a
 * list endpoint.
 */
export function scrubUrl(url: string): string {
  return scrubAt(url, 0)
}

/**
 * How many URLs deep a query value is followed — a `next` inside a `next`
 * inside a `next`. Past it the whole value is redacted, so a crafted URL
 * cannot make a logger recurse without end.
 */
const MAX_NESTING = 3

function scrubAt(url: string, depth: number): string {
  const withoutUserinfo = url.replace(USERINFO, `$1${REDACTED}@`)
  const separator = withoutUserinfo.indexOf("?")
  const path =
    separator === -1 ? withoutUserinfo : withoutUserinfo.slice(0, separator)
  const query =
    separator === -1 ? undefined : withoutUserinfo.slice(separator + 1)
  const scrubbedPath = scrubPath(path)
  if (!query) return scrubbedPath
  const scrubbedQuery = scrubQuery(query, isCallbackPath(path), depth)
  return scrubbedQuery ? `${scrubbedPath}?${scrubbedQuery}` : scrubbedPath
}

/** True when `path` is a provider callback, where `code` and `state` are secret. */
export function isCallbackPath(path: string): boolean {
  return CALLBACK_PATH.test(decode(path))
}

/**
 * True when the remaining segments of `path` are a single-use credential. An
 * absolute URL is judged by its path, so `https://…/invite/<token>` is one.
 */
export function isCredentialPath(path: string): boolean {
  return credentialPrefix(path) !== undefined
}

function credentialPrefix(path: string): string | undefined {
  const origin = ORIGIN.exec(path)?.[0] ?? ""
  const decoded = decode(path.slice(origin.length))
  return CREDENTIAL_PATHS.find((prefix) => decoded.startsWith(`${prefix}/`))
}

function scrubPath(path: string): string {
  const prefix = credentialPrefix(path)
  if (prefix === undefined) return path
  const origin = ORIGIN.exec(path)?.[0] ?? ""
  return `${origin}${prefix}/${REDACTED}`
}

/**
 * Split by hand rather than with `URLSearchParams`, which this package does
 * not reach for: it is platform-neutral and a malformed pair must survive.
 * Every other pair is left exactly as it arrived, so the line still reads
 * like the request.
 */
function scrubQuery(query: string, onCallback: boolean, depth: number): string {
  return query
    .split("&")
    .map((pair) => {
      const separator = pair.indexOf("=")
      const name = separator === -1 ? pair : pair.slice(0, separator)
      const lowered = decode(name).toLowerCase()
      const secret =
        SENSITIVE_QUERY.has(lowered) ||
        (onCallback && CALLBACK_QUERY.has(lowered))
      if (secret) return `${name}=${REDACTED}`
      if (separator === -1) return pair
      const value = pair.slice(separator + 1)
      const scrubbed = scrubNestedUrl(value, depth + 1)
      return scrubbed === value ? pair : `${name}=${scrubbed}`
    })
    .join("&")
}

/**
 * A query value that is a path on this origin, or an absolute URL, is
 * scrubbed as a URL of its own: `next=%2Finvite%2F<token>` carries the
 * invitation token as surely as `/invite/<token>` does. A changed value is
 * written back encoded the way it arrived, with the censor left readable;
 * an unchanged one is returned exactly as sent.
 */
function scrubNestedUrl(value: string, depth: number): string {
  const decoded = decode(value)
  if (!decoded.startsWith("/") && !ORIGIN.test(decoded)) return value
  if (depth > MAX_NESTING) return REDACTED
  const scrubbed = scrubAt(decoded, depth)
  if (scrubbed === decoded) return value
  if (decoded === value) return scrubbed
  return encodeURIComponent(scrubbed).replaceAll(ENCODED_REDACTED, REDACTED)
}

function decode(url: string): string {
  try {
    return decodeURIComponent(url)
  } catch {
    // Invalid encoding still must not expose a plainly visible credential.
    return url
  }
}
