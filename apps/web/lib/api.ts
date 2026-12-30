import {
  API_BASE_PATH,
  BROWSER_MARKER_HEADER,
  BROWSER_MARKER_VALUE,
  REQUEST_ID_HEADER,
} from "@acme/shared/constants"
import {
  type CursorPage,
  type Envelope,
  isProblemCode,
  type ProblemCode,
  type ProblemDetails,
  type ProblemError,
} from "@acme/shared/types"
import {
  isPlanLimitProblem,
  type PlanLimitReached,
  problemType,
} from "@acme/shared/types/problem"

import { env } from "@/lib/env"

/**
 * The one way the web app talks to the NestJS API.
 *
 * Every request — Server Component, route handler, React Query, mutation —
 * goes through `api()`. Nothing else in the app builds a URL to the API or
 * calls `fetch` against it, so the base path, the timeout, the credentials
 * mode and the error shape are decided exactly once, here.
 *
 * The wire contract itself — the base path, the headers, the problem-details
 * catalogue — is imported from `@acme/shared`, which both apps compile
 * against. Nothing here restates it.
 */

export const apiConfig = {
  exportTimeoutMs: 120_000,
  /** Bounds the network request and reading the body, not just the connect. */
  requestTimeoutMs: 15_000,
  /**
   * The most pages `apiAll` reads before it stops: 20 of `MAX_PAGE_SIZE` is
   * 2,000 rows, far past any list a screen shows whole.
   */
  maxListPages: 20,
} as const

export type {
  CursorPage,
  Envelope,
  PlanLimitReached,
  ProblemDetails,
  ProblemError,
}

/** Authenticated file exports share the API error and session boundary. */
export async function apiDownload(
  path: string,
  init: ApiRequestInit,
  filename: string
): Promise<void> {
  const response = await fetch(apiUrl(path, init.query), {
    credentials: "include",
    cache: "no-store",
    headers: { [BROWSER_MARKER_HEADER]: BROWSER_MARKER_VALUE, ...init.headers },
    signal: AbortSignal.timeout(apiConfig.exportTimeoutMs),
  })
  if (!response.ok) throw await problemFrom(response)
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = filename
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * Every code the API's exception filter can raise, plus `unknown` for the
 * responses that are not problem documents at all — a proxy timing out, a
 * gateway's HTML error page — which still have to land somewhere.
 */
export type ApiErrorCode = ProblemCode | "unknown"

/** A non-2xx API response, typed from its `application/problem+json` body. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly requestId: string | null = null,
    readonly errors: ProblemError[] = [],
    readonly retryAfterSeconds: number | null = null,
    /**
     * The problem's extension members (RFC 9457 § 3.2): every member of the
     * body beyond the standard ones. Only `plan_limit_reached` carries any —
     * `limit`, `current` and `upgrade_path` (registry § HTTP names) — and
     * `planLimitOf` is how a screen reads them.
     */
    readonly extensions: Readonly<Record<string, unknown>> = {}
  ) {
    super(message)
    this.name = "ApiError"
  }
}

export function isApiError(
  error: unknown,
  code?: ApiErrorCode
): error is ApiError {
  return (
    error instanceof ApiError && (code === undefined || error.code === code)
  )
}

type ProblemBody = Partial<ProblemDetails> & Record<string, unknown>

/** Builds an `ApiError` from a failed response, tolerating non-JSON bodies. */
export async function problemFrom(response: Response): Promise<ApiError> {
  let body: ProblemBody | null = null
  try {
    const parsed: unknown = await response.clone().json()
    body =
      typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
        ? (parsed as ProblemBody)
        : null
  } catch {
    body = null
  }
  const code = body?.code
  const retryAfter = Number(response.headers.get("Retry-After"))
  const {
    type: _type,
    title: _title,
    status: _status,
    detail: _detail,
    code: _code,
    request_id: _requestId,
    errors: _errors,
    ...extensions
  } = body ?? {}
  return new ApiError(
    response.status,
    isProblemCode(code) ? code : "unknown",
    body?.detail ?? `${response.status} ${response.statusText}`.trim(),
    body?.request_id ?? response.headers.get(REQUEST_ID_HEADER),
    body?.errors ?? [],
    Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null,
    extensions
  )
}

/**
 * The limit a `403 plan_limit_reached` names — which one, its value on the
 * Workspace's plan, how much of it is held and the plan that lifts it — read
 * from the problem's extension members with the shared `isPlanLimitProblem`,
 * so a screen states the limit without knowing any plan's numbers (scope
 * 06). Null for any other error, or a body that does not carry them.
 */
export function planLimitOf(error: unknown): PlanLimitReached | null {
  if (!isApiError(error, "plan_limit_reached")) return null
  const problem = {
    ...error.extensions,
    type: problemType("plan_limit_reached"),
    title: "Plan limit reached",
    status: error.status,
    detail: error.message,
    code: error.code,
    request_id: error.requestId ?? "",
  }
  if (!isPlanLimitProblem(problem)) return null
  return {
    limit: problem.limit,
    current: problem.current,
    upgrade_path: problem.upgrade_path,
  }
}

/**
 * A fresh `Idempotency-Key` for one action (architecture 04 § Idempotency):
 * 128 random bits as 32 hex characters. Mint it when the action is first
 * submitted and send the same one when that action, with the same body, is
 * tried again, so a request whose answer never arrived is answered again by
 * the API rather than done twice. `getRandomValues`, not `randomUUID`, which
 * a browser offers only in a secure context.
 */
export function newIdempotencyKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    ""
  )
}

/**
 * One query parameter. An array repeats the parameter once per value
 * (`?outcome=a&outcome=b`), which is how the API reads a repeatable filter.
 */
export type QueryValue =
  | string
  | number
  | boolean
  | readonly (string | number | boolean)[]
  | null
  | undefined

export type ApiRequestInit = Omit<RequestInit, "body" | "headers"> & {
  /** Sent as JSON unless it is already a `FormData`/string body. */
  body?: unknown
  /** Plain object, so callers cannot smuggle in a `Headers` we cannot merge. */
  headers?: Record<string, string>
  /** Appended as a query string; `null` and `undefined` entries are dropped. */
  query?: Record<string, QueryValue>
}

/**
 * On the server we prefer the private origin, which skips the public internet
 * and the proxy hop. In the browser there is only the public one.
 */
export function apiUrl(path: string, query?: Record<string, QueryValue>) {
  const origin =
    typeof window === "undefined"
      ? (env.API_INTERNAL_URL ?? env.NEXT_PUBLIC_API_URL)
      : env.NEXT_PUBLIC_API_URL
  const base = `${origin.replace(/\/$/, "")}${API_BASE_PATH}`
  return `${base}${path.startsWith("/") ? path : `/${path}`}${search(query)}`
}

/**
 * The API's address as someone outside the deployment calls it, for a guide
 * to print: always the public origin, never the private one a Server
 * Component prefers.
 */
export function publicApiUrl(path = ""): string {
  return `${env.NEXT_PUBLIC_API_URL.replace(/\/$/, "")}${API_BASE_PATH}${path}`
}

function search(query?: Record<string, QueryValue>): string {
  if (!query) return ""
  const params = new URLSearchParams()
  for (const [name, value] of Object.entries(query)) {
    if (value === null || value === undefined || value === "") continue
    if (typeof value === "object") {
      for (const item of value) params.append(name, String(item))
    } else params.set(name, String(value))
  }
  const serialised = params.toString()
  return serialised ? `?${serialised}` : ""
}

/**
 * A signal that aborts when either does: the caller's (React Query's, on
 * unmount) or the request timeout. `AbortSignal.any` where the browser has
 * it; Safari before 17.4, inside Next 16's supported range, does not.
 */
function eitherSignal(first: AbortSignal, second: AbortSignal): AbortSignal {
  if ("any" in AbortSignal) return AbortSignal.any([first, second])
  const either = new AbortController()
  for (const signal of [first, second]) {
    if (signal.aborted) {
      either.abort(signal.reason)
      break
    }
    signal.addEventListener("abort", () => either.abort(signal.reason), {
      once: true,
    })
  }
  return either.signal
}

/**
 * Calls the API and returns the parsed body, or throws an `ApiError`.
 *
 * Server Components have no ambient cookie jar: pass the incoming session on
 * explicitly, `apiData("/auth/me", { headers: { cookie } })`, reading `cookie`
 * from `next/headers` in the Server Component itself.
 */
export async function api<T>(
  path: string,
  init: ApiRequestInit = {}
): Promise<T> {
  const { body, query, headers, signal, cache, ...rest } = init
  const raw =
    body === undefined || typeof body === "string" || body instanceof FormData

  const timeout = AbortSignal.timeout(apiConfig.requestTimeoutMs)
  const response = await fetch(apiUrl(path, query), {
    ...rest,
    // The session is an HttpOnly cookie the API owns; JS never reads it.
    credentials: "include",
    // Session-scoped data is never a build artifact.
    cache: cache ?? "no-store",
    signal: signal ? eitherSignal(signal, timeout) : timeout,
    headers: {
      Accept: "application/json",
      // The API checks this together with `Origin` on state-changing
      // requests: a form posted from another site can set neither.
      [BROWSER_MARKER_HEADER]: BROWSER_MARKER_VALUE,
      ...(raw ? {} : { "Content-Type": "application/json" }),
      ...headers,
    },
    body: raw ? (body as BodyInit | undefined) : JSON.stringify(body),
  })

  if (!response.ok) throw await problemFrom(response)
  if (response.status === 204) return undefined as T

  const text = await response.text()
  return (text ? JSON.parse(text) : undefined) as T
}

/**
 * One resource: the API answers `{ data: … }` (`Envelope<T>`, architecture 04
 * § Pagination) and this returns what is inside it, so a caller never
 * unwraps by hand.
 */
export async function apiData<T>(
  path: string,
  init: ApiRequestInit = {}
): Promise<T> {
  const envelope = await api<Envelope<T>>(path, init)
  return envelope.data
}

/**
 * One page of a list: every list answers `{ data, next_cursor, has_more }`
 * (`CursorPage<T>`), keyset paged. Pass the previous page's `next_cursor` as
 * `cursor` for the next one; a cursor belongs to the query that produced it,
 * so a changed filter starts again without one.
 */
export async function apiPage<T>(
  path: string,
  init: ApiRequestInit & { cursor?: string | null; limit?: number } = {}
): Promise<CursorPage<T>> {
  const { cursor, limit, query, ...rest } = init
  return api<CursorPage<T>>(path, {
    ...rest,
    query: { ...query, cursor, limit },
  })
}

/**
 * A whole list, for a screen that must show all of one — a Workspace's
 * Members and its invitations, whose counts are the seat counter. It follows
 * `next_cursor` a page of `limit` at a time until `has_more` is false, or
 * until `apiConfig.maxListPages`, when `complete` says the list went on.
 */
export async function apiAll<T>(
  path: string,
  init: ApiRequestInit & { limit?: number } = {}
): Promise<{ data: T[]; complete: boolean }> {
  const data: T[] = []
  let cursor: string | null = null
  for (let page = 0; page < apiConfig.maxListPages; page += 1) {
    const result: CursorPage<T> = await apiPage<T>(path, { ...init, cursor })
    data.push(...result.data)
    if (!result.has_more || !result.next_cursor) {
      return { data, complete: true }
    }
    cursor = result.next_cursor
  }
  return { data, complete: false }
}

/**
 * One event of a `text/event-stream` response: its name (`message` when the
 * stream names none), its `data` parsed as JSON — or the text itself where it
 * is not JSON — and its `id` when the event carried one.
 */
export type SseFrame = { id?: number; event: string; data: unknown }

/**
 * Reads server-sent events out of text that arrives in pieces: `push` takes
 * the next piece and returns the events it completed. A line may end in LF,
 * CRLF or CR and may be cut anywhere between two reads, the CRLF itself
 * included; `data:` lines of one event join with a newline; a line starting
 * with `:` is a comment — the API's keep-alive — and says nothing; an event
 * ends at a blank line, and one with no data is dropped (WHATWG HTML §
 * 9.2.6). An `id` belongs to the event that carried it, never to the ones
 * after it.
 */
export function sseParser(): { push: (chunk: string) => SseFrame[] } {
  let buffer = ""
  let event = ""
  let id: number | undefined
  let data: string[] = []

  function dispatch(frames: SseFrame[]) {
    if (data.length > 0) {
      const text = data.join("\n")
      let parsed: unknown = text
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = text
      }
      frames.push({
        ...(id === undefined ? {} : { id }),
        event: event || "message",
        data: parsed,
      })
    }
    event = ""
    id = undefined
    data = []
  }

  function line(text: string, frames: SseFrame[]) {
    if (text === "") {
      dispatch(frames)
      return
    }
    if (text.startsWith(":")) return
    const colon = text.indexOf(":")
    const field = colon < 0 ? text : text.slice(0, colon)
    let value = colon < 0 ? "" : text.slice(colon + 1)
    if (value.startsWith(" ")) value = value.slice(1)
    if (field === "event") event = value
    else if (field === "data") data.push(value)
    else if (field === "id") {
      const parsed = Number(value)
      id = value !== "" && Number.isInteger(parsed) ? parsed : undefined
    }
  }

  return {
    push(chunk) {
      buffer += chunk
      const frames: SseFrame[] = []
      for (;;) {
        const end = buffer.search(/[\r\n]/)
        if (end < 0) break
        // A CR that ends the piece may be half of a CRLF: wait for the rest.
        if (buffer[end] === "\r" && end === buffer.length - 1) break
        const terminator = buffer.startsWith("\r\n", end) ? 2 : 1
        line(buffer.slice(0, end), frames)
        buffer = buffer.slice(end + terminator)
      }
      return frames
    },
  }
}

/**
 * `GET`s a `text/event-stream` and yields each event as it arrives, until
 * the response ends. A non-2xx answer throws an `ApiError` as `api()` does.
 * The request timeout bounds only the wait for the response to start: a
 * stream stays open for as long as the server writes to it, and ends when it
 * closes it or the caller's `signal` aborts — a dropped connection rejects
 * the read. `onOpen` is told once the response has started, before its first
 * event. Leaving the loop early cancels the response.
 */
export async function* apiStream(
  path: string,
  init: Pick<ApiRequestInit, "headers" | "query" | "signal"> & {
    onOpen?: () => void
  } = {}
): AsyncGenerator<SseFrame, void, void> {
  const { query, headers, signal, onOpen } = init
  const starting = new AbortController()
  const timer = setTimeout(
    () => starting.abort(new DOMException("Timed out", "TimeoutError")),
    apiConfig.requestTimeoutMs
  )
  let response: Response
  try {
    response = await fetch(apiUrl(path, query), {
      credentials: "include",
      cache: "no-store",
      signal: signal ? eitherSignal(signal, starting.signal) : starting.signal,
      headers: {
        Accept: "text/event-stream",
        [BROWSER_MARKER_HEADER]: BROWSER_MARKER_VALUE,
        ...headers,
      },
    })
  } finally {
    clearTimeout(timer)
  }

  if (!response.ok) throw await problemFrom(response)
  onOpen?.()
  if (!response.body) return

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const parser = sseParser()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      yield* parser.push(decoder.decode(value, { stream: true }))
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}
