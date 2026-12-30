import { createHash } from "node:crypto"
import { setTimeout as delay } from "node:timers/promises"

import type { ModelProvider } from "@acme/shared/constants/enums"

import type {
  AiProvider,
  ProviderEvent,
  ProviderRequest,
  StopReason,
} from "./ai-provider.js"
import { ProviderError, type ProviderErrorCode } from "./provider-error.js"
import { requestUsage } from "./token-usage.js"

/**
 * One scripted model call: what the stub streams when a request reaches this
 * turn. A request's turn is the number of tool rounds already in its
 * messages, so a script is stateless and a retried call replays its turn.
 */
export interface StubTurn {
  /** The text, one delta each; none for a turn that only calls tools. */
  deltas?: readonly string[]
  /** Waited before each delta, so a stream, or a stop, can be observed. */
  delayMs?: number
  /** Tool calls emitted after the text; the turn then stops on `tool_use`. */
  toolCalls?: readonly { name: string; input: Record<string, unknown> }[]
  /** Why the turn stops; `tool_use` with tool calls, else `end_turn`. */
  stopReason?: StopReason
  /** A failure thrown once `afterDeltas` deltas (default none) have streamed. */
  fail?: { code: ProviderErrorCode; retryable: boolean; afterDeltas?: number }
}

export interface StubProviderOptions {
  tokenCount?: number
  delayMs?: number
  /** Deterministic fraction of prompt hashes refused; no ambient randomness. */
  failureRate?: number
  /** A tool call to emit after the text, for a deterministic tool-use journey. */
  toolCall?: { name: string; input: Record<string, unknown> }
  /**
   * A script of model calls for a multi-step journey (chat's tool loop):
   * turn `n` answers the request that carries `n` tool rounds, and the last
   * turn answers every later one. Replaces the single completion above.
   */
  turns?: readonly StubTurn[]
}

/** Explicitly injected by tests/preview only; missing platform keys never select a stub. */
export class StubProvider implements AiProvider {
  constructor(
    readonly key: ModelProvider = "anthropic",
    private readonly options: StubProviderOptions = {}
  ) {
    if (
      !Number.isSafeInteger(options.tokenCount ?? 16) ||
      (options.tokenCount ?? 16) < 0 ||
      !Number.isFinite(options.delayMs ?? 0) ||
      (options.delayMs ?? 0) < 0 ||
      !Number.isFinite(options.failureRate ?? 0) ||
      (options.failureRate ?? 0) < 0 ||
      (options.failureRate ?? 0) > 1
    ) {
      throw new Error("Invalid stub provider options.")
    }
  }

  contextWindow(_model: string): number {
    return 200_000
  }

  async *run(
    request: ProviderRequest,
    signal: AbortSignal
  ): AsyncIterable<ProviderEvent> {
    if (signal.aborted) throw new ProviderError("aborted", false)
    const digest = createHash("sha256")
      .update(request.system)
      .update(JSON.stringify(request.messages))
      .digest("hex")
    try {
      if (this.options.delayMs)
        await delay(this.options.delayMs, undefined, { signal })
    } catch {
      throw new ProviderError("aborted", false)
    }
    if (signal.aborted) throw new ProviderError("aborted", false)
    if (
      parseInt(digest.slice(0, 8), 16) / 0x1_0000_0000 <
      (this.options.failureRate ?? 0)
    ) {
      throw new ProviderError("transport", true)
    }
    const tokens = this.options.tokenCount ?? 16
    const usage = requestUsage({ inputTokens: tokens, outputTokens: tokens })
    if (this.options.turns?.length) {
      yield* this.scripted(this.options.turns, request, digest, usage, signal)
      return
    }
    yield { type: "text", delta: `Stub completion ${digest}` }
    if (signal.aborted) throw new ProviderError("aborted", false)
    if (this.options.toolCall) {
      yield {
        type: "tool_call",
        id: `stub-tool-${digest}`,
        name: this.options.toolCall.name,
        input: structuredClone(this.options.toolCall.input),
      }
    }
    yield {
      type: "done",
      stopReason: this.options.toolCall ? "tool_use" : "end_turn",
      usage,
    }
  }

  /** The scripted turn this request has reached, streamed delta by delta. */
  private async *scripted(
    turns: readonly StubTurn[],
    request: ProviderRequest,
    digest: string,
    usage: Extract<ProviderEvent, { type: "done" }>["usage"],
    signal: AbortSignal
  ): AsyncIterable<ProviderEvent> {
    const rounds = request.messages.filter(
      (message) => "toolCalls" in message
    ).length
    const turn = turns[Math.min(rounds, turns.length - 1)]!
    const failAfter = turn.fail ? (turn.fail.afterDeltas ?? 0) : undefined
    let streamed = 0
    const failIfDue = () => {
      if (turn.fail && streamed === failAfter) {
        throw new ProviderError(turn.fail.code, turn.fail.retryable)
      }
    }
    failIfDue()
    for (const delta of turn.deltas ?? []) {
      try {
        if (turn.delayMs) await delay(turn.delayMs, undefined, { signal })
      } catch {
        throw new ProviderError("aborted", false)
      }
      if (signal.aborted) throw new ProviderError("aborted", false)
      yield { type: "text", delta }
      streamed += 1
      failIfDue()
    }
    const calls = turn.toolCalls ?? []
    for (const [index, call] of calls.entries()) {
      yield {
        type: "tool_call",
        id: `stub-tool-${digest.slice(0, 16)}-${index}`,
        name: call.name,
        input: structuredClone(call.input),
      }
    }
    yield {
      type: "done",
      stopReason: turn.stopReason ?? (calls.length ? "tool_use" : "end_turn"),
      usage,
    }
  }
}
