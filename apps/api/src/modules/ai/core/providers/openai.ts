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

/**
 * A turn's output items, as `response.output_item.done` delivered them. The
 * value is this adapter's own; anything else is the caller's mistake, which
 * no retry mends.
 */
function continuationItems(value: string): Record<string, unknown>[] {
  let items: unknown
  try {
    items = JSON.parse(value)
  } catch {
    items = undefined
  }
  if (
    !Array.isArray(items) ||
    items.some(
      (item) => !item || typeof item !== "object" || Array.isArray(item)
    )
  )
    throw new ProviderError("invalid_request", false)
  return items as Record<string, unknown>[]
}

function input(request: ProviderRequest): unknown[] {
  const turns = request.messages.flatMap((message): unknown[] => {
    if ("continuation" in message) {
      if (message.continuation.provider !== "openai")
        throw new ProviderError("invalid_request", false)
      // With `store: false` nothing is kept server-side, so a turn that
      // called a function goes back whole and in order: its reasoning items
      // (their `encrypted_content` is the reasoning), its messages with
      // their `phase`, and its function calls with their ids.
      return continuationItems(message.continuation.value)
    }
    if (message.role === "tool") {
      return [
        {
          type: "function_call_output",
          call_id: message.callId,
          output: toolOutput(message.output, message.error),
        },
      ]
    }
    if ("toolCalls" in message) {
      return message.toolCalls.map((call) => ({
        type: "function_call",
        call_id: call.id,
        name: encodeToolName(call.name),
        arguments: JSON.stringify(call.input),
      }))
    }
    return [{ role: message.role, content: message.content }]
  })
  // The system prompt leads `input` as a developer message. From GPT-6.2 a
  // top-level `instructions` is appended after `input` and billed uncached
  // on every request; the leading message is the stable prefix OpenAI's
  // guide asks for, and it means the same on the older models.
  return request.system
    ? [{ role: "developer", content: request.system }, ...turns]
    : turns
}

/**
 * `input_tokens` is the whole prompt: it includes the tokens read from the
 * cache (`cached_tokens`) and those billed as a cache write
 * (`cache_write_tokens`), which do not overlap. The long-prompt tier is
 * decided on that whole prompt.
 */
function tokenUsage(value: unknown, threshold?: number): TokenUsage {
  const usage = record(value)
  const input = count(usage.input_tokens)
  const details =
    usage.input_tokens_details == null ? {} : record(usage.input_tokens_details)
  const cached = count(details.cached_tokens ?? 0)
  const written = count(details.cache_write_tokens ?? 0)
  if (cached + written > input) invalidResponse()
  return requestUsage(
    {
      inputTokens: input - cached - written,
      cachedInputTokens: cached,
      cacheWriteInputTokens: written,
      outputTokens: count(usage.output_tokens),
    },
    threshold
  )
}

interface FunctionCall {
  id: string
  name: string
  json: string
  done: boolean
}

/**
 * Stateless Responses SSE adapter over the protected transport.
 *
 * It sends `store: false` and no `temperature` or `reasoning`: GPT-6.2 Sol
 * reasons at `medium` effort when none is named and does not support
 * sampling parameters. A model that reasons is also sent
 * `include: ["reasoning.encrypted_content"]` (`providerModelParams`), so
 * each reasoning item comes back with the content a later request needs:
 * a turn that stops for a function hands its items back in its
 * `continuation` (architecture 10 § What the adapters send). Native search
 * (`web_search`) is not offered here: `assertProviderRequest` refuses it.
 */
export class OpenAiProvider implements AiProvider {
  readonly key = "openai"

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
      assertProviderRequest(request)
      const open = (transportSignal: AbortSignal) =>
        this.transport.stream(PROVIDER_ENDPOINTS.openai, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${this.apiKey}`,
          },
          body: serializeProviderRequest({
            model: request.model,
            input: input(request),
            max_output_tokens: request.maxOutputTokens,
            ...providerModelParams(this.key, request.model, request.params),
            store: false,
            stream: true,
            tools: request.tools.map((tool) => ({
              type: "function",
              name: encodeToolName(tool.name),
              description: tool.description,
              parameters: tool.inputSchema,
              strict: false,
            })),
          }),
          timeoutMs: MAX_PROVIDER_REQUEST_MS,
          signal: transportSignal,
        })
      const threshold = longPromptThreshold(this.key, request.model)
      const calls = new Map<string, FunctionCall>()
      // Every finished output item by its place in the response's output.
      const items = new Map<number, Record<string, unknown>>()
      let refusal = false
      let terminal: Extract<ProviderEvent, { type: "done" }> | undefined
      let sentinel = false
      for await (const event of providerEvents(open, signal, this.timeoutMs)) {
        if (event.data === "[DONE]") {
          if (!terminal || sentinel) invalidResponse()
          sentinel = true
          continue
        }
        const payload = record(parseJson(event.data))
        if (terminal) invalidResponse()
        switch (string(payload.type)) {
          case "error":
            return streamError(payload)
          case "response.failed": {
            const response = record(payload.response)
            if (response.usage != null)
              yield {
                type: "usage",
                usage: tokenUsage(response.usage, threshold),
              }
            return streamError(response.error)
          }
          case "response.output_text.delta":
            yield { type: "text", delta: string(payload.delta) }
            break
          case "response.refusal.delta":
            refusal = true
            yield { type: "text", delta: string(payload.delta) }
            break
          case "response.output_item.added": {
            const item = record(payload.item)
            if (item.type !== "function_call") break
            const id = string(item.id)
            if (calls.has(id)) invalidResponse()
            calls.set(id, {
              id: string(item.call_id),
              name: decodeToolName(string(item.name)),
              json: string(item.arguments),
              done: false,
            })
            break
          }
          case "response.function_call_arguments.delta": {
            const call = calls.get(string(payload.item_id))
            if (!call || call.done) invalidResponse()
            call.json += string(payload.delta)
            break
          }
          case "response.function_call_arguments.done": {
            const call = calls.get(string(payload.item_id))
            if (!call || call.done) invalidResponse()
            if (call.json !== string(payload.arguments)) invalidResponse()
            // The output-item close below is authoritative for id/name as well.
            break
          }
          case "response.output_item.done": {
            const item = record(payload.item)
            // The finished item is the one to send back: a reasoning item's
            // `encrypted_content` may be incomplete before this event.
            const index = count(payload.output_index)
            if (items.has(index)) invalidResponse()
            items.set(index, item)
            if (item.type !== "function_call") break
            const call = calls.get(string(item.id))
            if (
              !call ||
              call.done ||
              call.id !== item.call_id ||
              call.name !== decodeToolName(string(item.name))
            )
              invalidResponse()
            if (call.json !== string(item.arguments)) invalidResponse()
            call.done = true
            yield {
              type: "tool_call",
              id: call.id,
              name: call.name,
              input: record(parseJson(call.json)),
            }
            break
          }
          case "response.completed":
          case "response.incomplete": {
            if ([...calls.values()].some((call) => !call.done))
              invalidResponse()
            const response = record(payload.response)
            let reason: StopReason = refusal
              ? "refusal"
              : calls.size
                ? "tool_use"
                : "end_turn"
            if (payload.type === "response.incomplete") {
              const incomplete = record(response.incomplete_details)
              if (
                incomplete.reason === "max_output_tokens" ||
                incomplete.reason === "max_tokens"
              )
                reason = "max_tokens"
              else if (incomplete.reason === "content_filter")
                reason = "refusal"
              else invalidResponse()
            }
            terminal = {
              type: "done",
              stopReason: reason,
              // The reference shows a response cut short with no usage at
              // all; a completed one always reports it.
              usage:
                payload.type === "response.incomplete" && response.usage == null
                  ? requestUsage({})
                  : tokenUsage(response.usage, threshold),
              ...(reason === "tool_use"
                ? {
                    continuation: {
                      provider: this.key,
                      value: JSON.stringify(
                        [...items]
                          .sort(([left], [right]) => left - right)
                          .map(([, item]) => item)
                      ),
                      pendingTools: false,
                    },
                  }
                : {}),
            }
            // Responses reports usage at the terminal event. Publish it before
            // EOF so a later transport error does not erase billed usage.
            yield { type: "usage", usage: { ...terminal.usage } }
            break
          }
          default:
            break
        }
      }
      // A semantic completion is not a clean transport completion until HTTP EOF.
      if (!terminal) invalidResponse()
      yield terminal
    } catch (error) {
      throw providerError(error, signal)
    }
  }
}
