import { Buffer } from "node:buffer"

import type { ProviderRequest } from "./ai-provider.js"
import { MAX_SSE_FRAME_CHARACTERS } from "./provider-config.js"
import { ProviderError, providerError } from "./provider-error.js"
import { untrustedData } from "./untrusted-data.js"

export function invalidResponse(): never {
  throw new ProviderError("invalid_response", true)
}

export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return invalidResponse()
  }
  return value as Record<string, unknown>
}

export function string(value: unknown): string {
  if (typeof value !== "string") return invalidResponse()
  return value
}

export function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    return invalidResponse()
  }
  return value
}

export function parseJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown
  } catch {
    return invalidResponse()
  }
}

/**
 * Marks a tool name this module encoded. No provider-native tool
 * (`web_search`, `code_execution`, …) starts with it, so a name without it
 * passes through `decodeToolName` untouched.
 */
const TOOL_NAME_PREFIX = "tool_"

/**
 * Dotted tool names (`draft.write`) cannot be sent as a provider function
 * name (`^[a-zA-Z0-9_-]{1,64}$`), so every one is sent base64url-encoded
 * behind `TOOL_NAME_PREFIX`.
 */
export function encodeToolName(name: string): string {
  const encoded = `${TOOL_NAME_PREFIX}${Buffer.from(name, "utf8").toString("base64url")}`
  if (!name || encoded.length > 64) {
    throw new ProviderError("invalid_request", false)
  }
  return encoded
}

export function decodeToolName(name: string): string {
  if (!name.startsWith(TOOL_NAME_PREFIX)) return name
  const decoded = Buffer.from(
    name.slice(TOOL_NAME_PREFIX.length),
    "base64url"
  ).toString("utf8")
  if (!decoded || encodeToolName(decoded) !== name) return invalidResponse()
  return decoded
}

export function assertProviderRequest(
  request: ProviderRequest,
  nativeSearch = false
): void {
  // Both function-tool APIs expect an object root. In particular, Anthropic
  // rejects root oneOf/allOf/anyOf even when type: object is also present.
  // Reject incompatible schemas locally, rather than spending a vendor request.
  for (const { name, inputSchema } of request.tools) {
    if (nativeSearch && name === "web.search") continue
    if (
      inputSchema.type !== "object" ||
      "oneOf" in inputSchema ||
      "allOf" in inputSchema ||
      "anyOf" in inputSchema
    ) {
      throw new ProviderError("invalid_request", false)
    }
  }
  // Search is always provider-executed; never downgrade it to a client function.
  if (
    !nativeSearch &&
    request.tools.some((tool) => tool.name === "web.search")
  ) {
    throw new ProviderError("invalid_request", false)
  }
}

export function toolOutput(output: unknown, error?: string): string {
  return untrustedData(
    "tool_result",
    error === undefined ? output : { output, error }
  )
}

export function streamError(value: unknown): never {
  const error = record(value)
  const code = error.code ?? error.type
  if (code === "rate_limit_error" || code === "rate_limit_exceeded") {
    throw new ProviderError("rate_limited", true)
  }
  if (
    code === "authentication_error" ||
    code === "permission_error" ||
    code === "invalid_api_key"
  ) {
    throw new ProviderError("authentication", false)
  }
  if (code === "invalid_request_error" || code === "invalid_request") {
    throw new ProviderError("invalid_request", false)
  }
  throw new ProviderError("transport", true)
}

export interface ServerEvent {
  event: string
  data: string
}

/** A silent provider is aborted even while its next HTTP chunk is pending. */
export async function* providerEvents(
  open: (signal: AbortSignal) => AsyncIterable<Uint8Array>,
  signal: AbortSignal,
  silenceMs: number
): AsyncIterable<ServerEvent> {
  if (signal.aborted) throw new ProviderError("aborted", false)
  const controller = new AbortController()
  let timedOut = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const abort = () => controller.abort()
  const reset = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, silenceMs)
  }
  signal.addEventListener("abort", abort, { once: true })
  reset()
  try {
    for await (const event of serverEvents(
      open(controller.signal),
      controller.signal
    )) {
      reset()
      yield event
    }
  } catch (error) {
    if (signal.aborted) throw new ProviderError("aborted", false)
    if (timedOut) throw new ProviderError("timeout", true)
    throw providerError(error, signal)
  } finally {
    clearTimeout(timer)
    signal.removeEventListener("abort", abort)
    controller.abort()
  }
}

/** Incremental UTF-8 SSE parsing, including CRLF split across network chunks. */
export async function* serverEvents(
  source: AsyncIterable<Uint8Array>,
  signal: AbortSignal
): AsyncIterable<ServerEvent> {
  const decoder = new TextDecoder("utf-8", { fatal: true })
  let pending = ""
  let event = "message"
  let data: string[] = []
  let frameLength = 0

  function line(value: string): ServerEvent | undefined {
    if (!value) {
      const result = data.length ? { event, data: data.join("\n") } : undefined
      event = "message"
      data = []
      frameLength = 0
      return result
    }
    frameLength += value.length
    if (frameLength > MAX_SSE_FRAME_CHARACTERS) return invalidResponse()
    if (value.startsWith(":")) return
    const colon = value.indexOf(":")
    const field = colon < 0 ? value : value.slice(0, colon)
    const raw = colon < 0 ? "" : value.slice(colon + 1)
    const content = raw.startsWith(" ") ? raw.slice(1) : raw
    if (field === "event") event = content
    if (field === "data") data.push(content)
    return undefined
  }

  function* consume(final: boolean): Generator<ServerEvent> {
    let start = 0
    for (let i = 0; i < pending.length; i++) {
      const character = pending[i]
      if (character !== "\n" && character !== "\r") continue
      if (character === "\r" && i === pending.length - 1 && !final) break
      const result = line(pending.slice(start, i))
      if (character === "\r" && pending[i + 1] === "\n") i++
      start = i + 1
      if (result) {
        if (signal.aborted) throw new ProviderError("aborted", false)
        yield result
      }
    }
    pending = pending.slice(start)
    if (pending.length + frameLength > MAX_SSE_FRAME_CHARACTERS)
      invalidResponse()
  }

  for await (const chunk of source) {
    if (signal.aborted) throw new ProviderError("aborted", false)
    try {
      pending += decoder.decode(chunk, { stream: true })
    } catch {
      invalidResponse()
    }
    yield* consume(false)
  }
  if (signal.aborted) throw new ProviderError("aborted", false)
  try {
    pending += decoder.decode()
  } catch {
    invalidResponse()
  }
  yield* consume(true)
  if (pending.length || data.length) invalidResponse()
}
