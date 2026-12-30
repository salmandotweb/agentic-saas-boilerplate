import type { ChatPartEvent } from "@acme/shared/schemas"

import type {
  AiProvider,
  ProviderContinuation,
  ProviderMessage,
  ProviderToolCall,
  StopReason,
  TokenUsage,
  ToolDefinition,
} from "../../ai/core/providers/ai-provider.js"
import {
  ProviderError,
  providerError,
} from "../../ai/core/providers/provider-error.js"
import {
  addTokenUsage,
  promptTokens,
} from "../../ai/core/providers/token-usage.js"
import type { ReplyEnd, ReplyUsage } from "./reply-outcome.js"

/** What a tool call came to, as the loop hands it back to the model and the reader. */
export type ToolCallResult =
  | { ok: true; output: unknown; summary: string }
  | { ok: false; error: string; summary: string }

/** The tools a reply's model may call (`ChatToolRegistry`). */
export interface ReplyTools {
  definitions: readonly ToolDefinition[]
  /** What the reader is told a call is, e.g. "Looked up projects". */
  titleOf(name: string): string
  /** Runs one call. Never throws: a refusal or a fault is a result. */
  run(
    name: string,
    input: unknown,
    signal: AbortSignal
  ): Promise<ToolCallResult>
}

export interface ReplyRunInput {
  provider: Pick<AiProvider, "run">
  /** The model id the provider is sent. */
  model: string
  system: string
  maxOutputTokens: number
  /** The most model calls this reply may make. */
  maxSteps: number
  /** The conversation so far (`historyMessages`). */
  history: readonly ProviderMessage[]
  tools: ReplyTools
  /** Each event of the reply, in order, as it happens. */
  emit(event: ChatPartEvent): Promise<void>
  /** Aborted when a Member stops the reply. */
  signal: AbortSignal
}

export interface ReplyRun {
  end: ReplyEnd
  /** The two totals the row stores. Null when no step reported any. */
  usage: ReplyUsage | null
  /**
   * The same steps added up as the provider reported them, every category
   * and the long-prompt share of each: what `priceUsage` prices. Absent when
   * no step reported any.
   */
  providerUsage?: TokenUsage
  /** The provider's failure, when `end` is one: the processor reads `retryable`. */
  failure?: ProviderError
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

/** A reply's ending with what its steps used, in both shapes. */
function ended(
  end: ReplyEnd,
  total: TokenUsage | null,
  failure?: ProviderError
): ReplyRun {
  return {
    end,
    usage: total && {
      // Input counts every part of the prompt the provider bills: uncached,
      // read from its cache and written to it.
      inputTokens: promptTokens(total),
      outputTokens: total.outputTokens,
    },
    ...(total ? { providerUsage: total } : {}),
    ...(failure ? { failure } : {}),
  }
}

/**
 * A reply's model-and-tool loop (scope 11, ADR-014): call the model with the
 * conversation, relay its text as it streams, and when it stops to ask for
 * tools, run each, hand the results back and call it again — at most
 * `maxSteps` model calls. Pure orchestration: it holds no database and no
 * credential, so the processor makes it real and a spec scripts it.
 *
 * It never throws for something a reply can end on: a provider's failure, a
 * stop and the step cap are each a `ReplyEnd`. A failure of `emit` — the
 * stream could not be written — does throw, and the job is retried.
 */
export async function runReply(input: ReplyRunInput): Promise<ReplyRun> {
  const { provider, tools, signal } = input
  const messages: ProviderMessage[] = [...input.history]
  let usage: TokenUsage | null = null

  for (let step = 1; step <= input.maxSteps; step += 1) {
    if (signal.aborted) return ended({ kind: "cancelled" }, usage)

    const calls: ProviderToolCall[] = []
    let text = ""
    let stepUsage: TokenUsage | null = null
    let stopReason: StopReason | null = null
    let continuation: ProviderContinuation | undefined
    let emitFailure: { error: unknown } | null = null
    try {
      for await (const event of provider.run(
        {
          model: input.model,
          params: {},
          system: input.system,
          messages,
          tools: [...tools.definitions],
          maxOutputTokens: input.maxOutputTokens,
        },
        signal
      )) {
        if (event.type === "text") {
          text += event.delta
          try {
            await input.emit({ event: "text", data: { delta: event.delta } })
          } catch (error) {
            emitFailure = { error }
            break
          }
        } else if (event.type === "tool_call") {
          // A call the provider ran itself is none of this loop's.
          if (!event.server) {
            calls.push({ id: event.id, name: event.name, input: event.input })
          }
        } else if (event.type === "usage") {
          // Cumulative for the call: the latest snapshot replaces the last.
          stepUsage = event.usage
        } else if (event.type === "done") {
          stepUsage = event.usage
          stopReason = event.stopReason
          continuation = event.continuation
        }
      }
    } catch (error) {
      usage = addTokenUsage(usage, stepUsage)
      if (signal.aborted) return ended({ kind: "cancelled" }, usage)
      const failure =
        error instanceof ProviderError ? error : providerError(error, signal)
      return ended(
        { kind: "provider_error", code: failure.code },
        usage,
        failure
      )
    }
    if (emitFailure) throw emitFailure.error
    usage = addTokenUsage(usage, stepUsage)
    if (signal.aborted) return ended({ kind: "cancelled" }, usage)
    if (stopReason === null) {
      // A stream that ended with no `done` never finished.
      const failure = new ProviderError("invalid_response", true)
      return ended(
        { kind: "provider_error", code: failure.code },
        usage,
        failure
      )
    }
    if (stopReason !== "tool_use" || calls.length === 0) {
      return ended({ kind: "finished", stopReason }, usage)
    }

    // The model's turn, as it is handed back. A provider that gave its own
    // record of the turn gets exactly that: it carries what this loop cannot
    // rebuild — Claude's thinking blocks, a Responses turn's reasoning items
    // — and both vendors require it back unchanged with the tool results.
    // The request's `system` and `tools` never change between steps, and
    // `messages` only grows, so what was sent before is sent again as it was.
    if (continuation) {
      messages.push({ role: "assistant", continuation })
    } else {
      // A provider with nothing of its own to keep: what it said, then what
      // it asked for.
      if (text.length > 0) messages.push({ role: "assistant", content: text })
      messages.push({ role: "assistant", toolCalls: calls })
    }
    for (const call of calls) {
      if (signal.aborted) return ended({ kind: "cancelled" }, usage)
      await input.emit({
        event: "tool_call",
        data: {
          id: call.id,
          name: call.name,
          title: tools.titleOf(call.name),
          input: asRecord(call.input),
        },
      })
      const result = await tools.run(call.name, call.input, signal)
      await input.emit({
        event: "tool_result",
        data: {
          id: call.id,
          state: result.ok ? "succeeded" : "failed",
          summary: result.summary,
        },
      })
      messages.push(
        result.ok
          ? { role: "tool", callId: call.id, output: result.output }
          : {
              role: "tool",
              callId: call.id,
              output: null,
              error: result.error,
            }
      )
    }
  }
  return ended({ kind: "step_limit" }, usage)
}
