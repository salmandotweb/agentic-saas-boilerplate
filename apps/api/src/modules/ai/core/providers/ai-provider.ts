import type { ModelProvider } from "@acme/shared/constants/enums"

export interface ModelParams {
  temperature?: number
}

export interface ProviderToolCall {
  id: string
  name: string
  input: unknown
  /** Executed by the provider, never by one of this app’s tool handlers. */
  server?: true
}

/**
 * Adapter-owned state: the provider's own wire content for one assistant
 * turn — a Claude turn's blocks with their thinking, a Responses turn's
 * output items with their encrypted reasoning. Other layers retain it
 * verbatim, never interpret it, and hand it back as the assistant message in
 * place of the text and tool calls they read from the same turn.
 */
export interface ProviderContinuation {
  provider: ModelProvider
  value: string
  pendingTools: boolean
}

export type ProviderMessage =
  | { role: "user" | "assistant"; content: string }
  | { role: "assistant"; toolCalls: ProviderToolCall[] }
  | { role: "assistant"; continuation: ProviderContinuation }
  | { role: "tool"; callId: string; output: unknown; error?: string }

export interface ToolDefinition {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

export interface ProviderRequest {
  model: string
  params: ModelParams
  system: string
  messages: ProviderMessage[]
  tools: ToolDefinition[]
  maxOutputTokens: number
}

/** The token categories a provider bills at separate rates. */
export interface TokenCounts {
  /** Input billed at the ordinary rate: neither read from nor written to a cache. */
  inputTokens: number
  /** Input read from the provider's cache. */
  cachedInputTokens: number
  /**
   * Input the provider reports as written to its cache. OpenAI writes one
   * without being asked; Anthropic only when a request marks a breakpoint,
   * which this module's adapter never does.
   */
  cacheWriteInputTokens: number
  /** Everything generated, a reasoning model's hidden tokens included. */
  outputTokens: number
}

/**
 * What one provider request used, or several added up (`addTokenUsage`).
 * The three input counts never overlap, so their sum is the prompt's length.
 */
export interface TokenUsage extends TokenCounts {
  webSearchRequests: number
  /**
   * The share of the counts above that belongs to requests whose prompt was
   * over the model's long-prompt threshold, which the vendor bills whole at a
   * second set of rates (`price-book.ts`). The adapter decides it per request,
   * from that request's own reported usage, so it survives being added up:
   * each count here is at most the count it is a share of.
   */
  longPrompt: TokenCounts
}

export type StopReason =
  "end_turn" | "tool_use" | "max_tokens" | "refusal" | "pause_turn"

export type ProviderEvent =
  | { type: "text"; delta: string }
  | ({ type: "tool_call" } & ProviderToolCall)
  | {
      type: "tool_result"
      id: string
      output: unknown
      error?: string
      name?: string
      server?: true
    }
  /** Cumulative usage for this call only; replace the prior snapshot, never add it. */
  | { type: "usage"; usage: TokenUsage }
  | {
      type: "done"
      stopReason: StopReason
      usage: TokenUsage
      /**
       * Set when the turn has to be handed back whole for the next call: it
       * stopped for a tool, or the request offered the provider's own search.
       */
      continuation?: ProviderContinuation
    }

/** One call only: orchestration, retries, persistence and tools belong to the executor. */
export interface AiProvider {
  readonly key: ModelProvider
  run(
    request: ProviderRequest,
    signal: AbortSignal
  ): AsyncIterable<ProviderEvent>
  contextWindow(model: string): number
}

/** Structurally implemented by OutboundHttp; no vendor SDK or Nest type crosses here. */
export interface ProviderTransport {
  stream(
    url: string,
    options: {
      method: "POST"
      headers: Record<string, string>
      body: string
      timeoutMs: number
      signal: AbortSignal
    }
  ): AsyncIterable<Uint8Array>
}
