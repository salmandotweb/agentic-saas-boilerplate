import { aiConfig } from "../../ai.config.js"
import { longPromptThreshold } from "../../price-book.js"

import type {
  AiProvider,
  ProviderEvent,
  ProviderRequest,
  ProviderTransport,
  StopReason,
  TokenUsage,
} from "./ai-provider.js"
import {
  DEFAULT_PROVIDER_TIMEOUT_MS,
  MAX_PROVIDER_REQUEST_MS,
  PROVIDER_ENDPOINTS,
  providerContextWindow,
  providerModelParams,
  serializeProviderRequest,
} from "./provider-config.js"
import { ProviderError, providerError } from "./provider-error.js"
import {
  assertProviderRequest,
  count,
  decodeToolName,
  encodeToolName,
  invalidResponse,
  parseJson,
  record,
  providerEvents,
  streamError,
  string,
  toolOutput,
} from "./provider-stream.js"
import { requestUsage } from "./token-usage.js"
import { untrustedData } from "./untrusted-data.js"

function continuationContent(value: string): Record<string, unknown>[] {
  const content = parseJson(value)
  if (!Array.isArray(content)) throw new ProviderError("invalid_request", false)
  return content.map(record)
}

function messages(request: ProviderRequest) {
  const result: { role: "user" | "assistant"; content: unknown[] }[] = []
  for (const message of request.messages) {
    const role = message.role === "tool" ? "user" : message.role
    const content =
      "continuation" in message
        ? (() => {
            if (message.continuation.provider !== "anthropic")
              throw new ProviderError("invalid_request", false)
            return continuationContent(message.continuation.value)
          })()
        : message.role === "tool"
          ? [
              {
                type: "tool_result",
                tool_use_id: message.callId,
                content: toolOutput(message.output, message.error),
                is_error: message.error !== undefined,
              },
            ]
          : "toolCalls" in message
            ? message.toolCalls.map((call) => ({
                type: "tool_use",
                id: call.id,
                name: encodeToolName(call.name),
                input: call.input,
              }))
            : [{ type: "text", text: message.content }]
    const previous = result.at(-1)
    if (previous?.role === role) previous.content.push(...content)
    else result.push({ role, content })
  }
  return result
}

function stopReason(value: unknown): StopReason {
  switch (value) {
    case "end_turn":
    case "stop_sequence":
      return "end_turn"
    case "tool_use":
    case "max_tokens":
    case "refusal":
    case "pause_turn":
      return value
    // The response filled the context window: Claude Opus 5.6 and Sonnet 5.6
    // stop with this where earlier models refused the request. The vendor
    // says to treat the response as truncated, which is what the output cap
    // already means to every caller.
    case "model_context_window_exceeded":
      return "max_tokens"
    default:
      return invalidResponse()
  }
}

interface ContentBlock {
  type: string
  id?: string
  name?: string
  input?: unknown
  json: string
  wire: Record<string, unknown>
}

/**
 * Messages SSE adapter; no retries, persistence or tool execution live here.
 *
 * It sends no `thinking`, no `output_config.effort`, no `tool_choice` and no
 * sampling parameter beyond `providerModelParams`: Claude Opus 5.6 and Sonnet
 * 5.6 think adaptively whatever is sent and run at `medium` effort when it is
 * omitted. What they think comes back as `thinking` blocks, which a turn that
 * stops for a tool hands back whole in its `continuation` (architecture 10
 * § What the adapters send).
 */
export class AnthropicProvider implements AiProvider {
  readonly key = "anthropic"

  constructor(
    private readonly transport: ProviderTransport,
    private readonly apiKey: string,
    private readonly timeoutMs = DEFAULT_PROVIDER_TIMEOUT_MS
  ) {}

  contextWindow(model: string): number {
    return providerContextWindow(model)
  }

  async *run(
    request: ProviderRequest,
    signal: AbortSignal
  ): AsyncIterable<ProviderEvent> {
    try {
      if (signal.aborted) throw new ProviderError("aborted", false)
      if (!this.apiKey) throw new ProviderError("unavailable", false)
      assertProviderRequest(request, true)
      const search = request.tools.some((tool) => tool.name === "web.search")
      const open = (transportSignal: AbortSignal) =>
        this.transport.stream(PROVIDER_ENDPOINTS.anthropic, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-api-key": this.apiKey,
            "anthropic-version": "2023-06-01",
          },
          body: serializeProviderRequest({
            model: request.model,
            system: request.system,
            messages: messages(request),
            max_tokens: request.maxOutputTokens,
            ...providerModelParams(this.key, request.model, request.params),
            stream: true,
            tools: request.tools.map((tool) =>
              tool.name === "web.search"
                ? {
                    type: "web_search_20260209",
                    name: "web_search",
                    max_uses: aiConfig.webSearchMaxUses,
                    // Current vendor defaults enable code execution. This capability
                    // grants search alone, so never opt into that separate tool.
                    allowed_callers: ["direct"],
                  }
                : {
                    name: encodeToolName(tool.name),
                    description: tool.description,
                    input_schema: tool.inputSchema,
                  }
            ),
          }),
          timeoutMs: MAX_PROVIDER_REQUEST_MS,
          signal: transportSignal,
        })
      const blocks = new Map<number, ContentBlock>()
      const content = new Map<number, Record<string, unknown>>()
      const serverCalls = new Set<string>()
      const serverResults = new Set<string>()
      for (const message of request.messages)
        if ("continuation" in message) {
          if (message.continuation.provider !== this.key)
            throw new ProviderError("invalid_request", false)
          for (const block of continuationContent(message.continuation.value)) {
            if (block.type === "server_tool_use")
              serverCalls.add(string(block.id))
            if (block.type === "web_search_tool_result")
              serverResults.add(string(block.tool_use_id))
          }
        }
      // The request's own counters, as the API last reported them. A long
      // prompt is priced by all three input counts together, so the share is
      // decided again at every snapshot.
      const threshold = longPromptThreshold(this.key, request.model)
      const reported = {
        inputTokens: 0,
        cachedInputTokens: 0,
        cacheWriteInputTokens: 0,
        outputTokens: 0,
        webSearchRequests: 0,
      }
      const usage = (): TokenUsage => requestUsage(reported, threshold)
      let started = false
      let stopped: StopReason | undefined
      let terminal: Extract<ProviderEvent, { type: "done" }> | undefined

      for await (const event of providerEvents(open, signal, this.timeoutMs)) {
        const payload = record(parseJson(event.data))
        if (terminal) invalidResponse()
        switch (string(payload.type)) {
          case "error":
            return streamError(payload.error)
          case "message_start": {
            if (started) invalidResponse()
            const initial = record(record(payload.message).usage)
            reported.inputTokens = count(initial.input_tokens)
            reported.cacheWriteInputTokens = count(
              initial.cache_creation_input_tokens ?? 0
            )
            reported.cachedInputTokens = count(
              initial.cache_read_input_tokens ?? 0
            )
            reported.outputTokens = count(initial.output_tokens)
            if (initial.server_tool_use != null)
              reported.webSearchRequests = count(
                record(initial.server_tool_use).web_search_requests ?? 0
              )
            started = true
            yield { type: "usage", usage: usage() }
            break
          }
          case "content_block_start": {
            if (!started || stopped) invalidResponse()
            const index = count(payload.index)
            if (blocks.has(index) || content.has(index)) invalidResponse()
            const block = record(payload.content_block)
            const type = string(block.type)
            if (type === "tool_use" || type === "server_tool_use") {
              if (
                type === "server_tool_use" &&
                (!search || block.name !== "web_search")
              )
                invalidResponse()
              blocks.set(index, {
                type,
                id: string(block.id),
                name: decodeToolName(string(block.name)),
                input: block.input,
                json: "",
                wire: structuredClone(block),
              })
            } else {
              if (type === "web_search_tool_result" && !search)
                invalidResponse()
              blocks.set(index, {
                type,
                json: "",
                wire: structuredClone(block),
              })
              if (type === "text" && string(block.text)) {
                yield { type: "text", delta: string(block.text) }
              }
            }
            break
          }
          case "content_block_delta": {
            const block = blocks.get(count(payload.index))
            if (!block) invalidResponse()
            const delta = record(payload.delta)
            if (delta.type === "text_delta") {
              if (block.type !== "text") invalidResponse()
              block.wire.text =
                string(block.wire.text ?? "") + string(delta.text)
              yield { type: "text", delta: string(delta.text) }
            } else if (delta.type === "input_json_delta") {
              if (block.type !== "tool_use" && block.type !== "server_tool_use")
                invalidResponse()
              block.json += string(delta.partial_json)
            } else if (delta.type === "citations_delta") {
              if (block.type !== "text") invalidResponse()
              const citations = block.wire.citations ?? []
              if (!Array.isArray(citations)) invalidResponse()
              block.wire.citations = [...citations, record(delta.citation)]
            } else if (delta.type === "thinking_delta") {
              // Often empty: the text is omitted by default and the events
              // only keep the stream open. A `redacted_thinking` block has no
              // text field to add one to; it goes back as it arrived.
              if (block.type === "thinking")
                block.wire.thinking =
                  string(block.wire.thinking ?? "") + string(delta.thinking)
            } else if (delta.type === "signature_delta") {
              block.wire.signature =
                string(block.wire.signature ?? "") + string(delta.signature)
            }
            break
          }
          case "content_block_stop": {
            const index = count(payload.index)
            const block = blocks.get(index)
            if (!block) invalidResponse()
            if (block.type === "tool_use" || block.type === "server_tool_use") {
              const input = record(
                block.json ? parseJson(block.json) : (block.input ?? {})
              )
              block.wire.input = input
              const server = block.type === "server_tool_use"
              if (server) {
                if (serverCalls.has(string(block.id))) invalidResponse()
                serverCalls.add(string(block.id))
              }
              yield {
                type: "tool_call",
                id: string(block.id),
                name: server ? "web.search" : string(block.name),
                input,
                ...(server ? { server: true as const } : {}),
              }
            } else if (block.type === "web_search_tool_result") {
              const id = string(block.wire.tool_use_id)
              if (!serverCalls.has(id) || serverResults.has(id))
                invalidResponse()
              serverResults.add(id)
              const result = block.wire.content
              let error: string | undefined
              let output: unknown
              if (Array.isArray(result))
                output = result.map((item) => {
                  const row = record(item)
                  return {
                    url: string(row.url),
                    title: string(row.title),
                    ...(row.page_age == null
                      ? {}
                      : { page_age: string(row.page_age) }),
                  }
                })
              else {
                const failure = record(result)
                if (failure.type !== "web_search_tool_result_error")
                  invalidResponse()
                const code = string(failure.error_code)
                error = [
                  "too_many_requests",
                  "invalid_tool_input",
                  "max_uses_exceeded",
                  "query_too_long",
                  "request_too_large",
                  "unavailable",
                ].includes(code)
                  ? code
                  : "unavailable"
                output = { error }
              }
              yield {
                type: "tool_result",
                id,
                name: "web.search",
                server: true,
                output: untrustedData("web.search", output),
                ...(error ? { error } : {}),
              }
            }
            content.set(index, block.wire)
            blocks.delete(index)
            break
          }
          case "message_delta": {
            if (!started) invalidResponse()
            const delta = record(payload.delta)
            if (delta.stop_reason != null)
              stopped = stopReason(delta.stop_reason)
            const update = record(payload.usage)
            if (update.output_tokens !== undefined)
              reported.outputTokens = count(update.output_tokens)
            if (update.input_tokens !== undefined)
              reported.inputTokens = count(update.input_tokens)
            if (update.cache_creation_input_tokens !== undefined)
              reported.cacheWriteInputTokens = count(
                update.cache_creation_input_tokens
              )
            if (update.cache_read_input_tokens !== undefined)
              reported.cachedInputTokens = count(update.cache_read_input_tokens)
            if (update.server_tool_use != null)
              reported.webSearchRequests = count(
                record(update.server_tool_use).web_search_requests ?? 0
              )
            yield { type: "usage", usage: usage() }
            break
          }
          case "message_stop":
            if (!started || !stopped || blocks.size) invalidResponse()
            terminal = {
              type: "done",
              stopReason: stopped,
              usage: usage(),
              // The turn's blocks exactly as they arrived, thinking and
              // signatures included. A turn that stops for a tool is handed
              // back whole: Claude requires its thinking blocks with the
              // tool results, unchanged and in order, and a turn that called
              // search beside a client tool needs its unanswered
              // `server_tool_use` block back as well.
              ...(search || stopped === "tool_use"
                ? {
                    continuation: {
                      provider: this.key,
                      value: JSON.stringify(
                        [...content]
                          .sort(([left], [right]) => left - right)
                          .map(([, block]) => block)
                      ),
                      pendingTools: [...serverCalls].some(
                        (id) => !serverResults.has(id)
                      ),
                    },
                  }
                : {}),
            }
            break
          // Pings and future event types add no semantics to this boundary.
          default:
            break
        }
      }
      // Drain to a clean HTTP EOF before reporting success. Closing at message_stop
      // would look like an abandoned request to the transport's circuit breaker.
      if (!terminal) invalidResponse()
      yield terminal
    } catch (error) {
      throw providerError(error, signal)
    }
  }
}
