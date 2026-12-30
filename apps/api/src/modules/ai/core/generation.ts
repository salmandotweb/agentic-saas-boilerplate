import type {
  ProviderEvent,
  StopReason,
  TokenUsage,
} from "./providers/ai-provider.js"
import {
  ProviderError,
  type ProviderErrorCode,
} from "./providers/provider-error.js"
import { promptTokens } from "./providers/token-usage.js"

/**
 * One generation's provider call, read to its end (scope 07): the text the
 * model streamed, the usage it last reported and why it stopped. Pure: the
 * processor makes the call, this decides what it amounts to.
 */
export interface Completion {
  text: string
  stopReason: StopReason
  /** The whole prompt, as the row stores it: `promptTokens(usage)`. */
  inputTokens: number
  outputTokens: number
  /**
   * The call's usage as the provider reported it, every category and its
   * long-prompt share: what `priceUsage` prices. The row keeps the two
   * totals above; a product that stores spend prices this.
   */
  usage: TokenUsage
}

/** How a generation ends, as its row records it. */
export type GenerationOutcome =
  | {
      state: "succeeded"
      output: string
      inputTokens: number
      outputTokens: number
    }
  | {
      state: "failed"
      failure: string
      inputTokens: number | null
      outputTokens: number | null
    }

/**
 * Reads a provider's events to the end: the text deltas in order, and the
 * usage the `done` event reports — cumulative for the call. Input counts
 * every part of the prompt the provider bills: uncached, read from its cache
 * and written to it. A stream that
 * ends with no `done` never finished: the adapters refuse one already, and
 * this refuses it the same way, `invalid_response`, retryable.
 */
export async function collectCompletion(
  events: AsyncIterable<ProviderEvent>
): Promise<Completion> {
  let text = ""
  for await (const event of events) {
    if (event.type === "text") text += event.delta
    else if (event.type === "done") {
      return {
        text,
        stopReason: event.stopReason,
        inputTokens: promptTokens(event.usage),
        outputTokens: event.usage.outputTokens,
        usage: event.usage,
      }
    }
  }
  throw new ProviderError("invalid_response", true)
}

/**
 * What a finished call amounts to. An answer is kept whole, even one the
 * output cap cut short (`max_tokens`); a refusal, or an answer with no text,
 * is a failure the reader can act on. The usage is recorded either way: the
 * provider billed it.
 */
export function outcomeOf(
  completion: Omit<Completion, "usage">
): GenerationOutcome {
  const usage = {
    inputTokens: completion.inputTokens,
    outputTokens: completion.outputTokens,
  }
  if (completion.stopReason === "refusal") {
    return { state: "failed", failure: GENERATION_FAILURES.refusal, ...usage }
  }
  if (completion.text.trim().length === 0) {
    return { state: "failed", failure: GENERATION_FAILURES.empty, ...usage }
  }
  return { state: "succeeded", output: completion.text, ...usage }
}

/**
 * Why a generation failed, in words its reader can act on (scope 07). The
 * provider's own message, body and status never reach the row: a
 * `ProviderError` carries a code and nothing else (`provider-error.ts`), and
 * each code maps to a sentence here. `notStarted` is the one no provider
 * caused: the generation was written, but its job never reached the queue.
 */
export const GENERATION_FAILURES = {
  refusal:
    "The model declined to answer this prompt. Rephrase it and try again.",
  empty: "The model returned an empty answer. Try again.",
  unavailable:
    "This model isn't set up on this deployment. Choose another model or ask whoever runs it to add one.",
  aborted: "The generation was stopped before it finished. Try again.",
  timeout: "The model took too long to answer. Try again in a few minutes.",
  rate_limited:
    "The model's provider is busy right now. Try again in a few minutes.",
  authentication:
    "The model's provider did not accept this deployment's credentials. Ask whoever runs it to check them.",
  invalid_request:
    "The model's provider could not take this prompt. Rephrase it and try again.",
  context_too_large:
    "This prompt is too long for the model. Shorten it and try again.",
  transport:
    "We couldn't reach the model's provider. Try again in a few minutes.",
  invalid_response: "The model's answer could not be read. Try again.",
  notStarted: "We couldn't start this generation. Try again.",
} as const satisfies Record<
  ProviderErrorCode | "refusal" | "empty" | "notStarted",
  string
>

/** The failure a provider error settles a generation with, by its code alone. */
export function providerFailure(
  code: ProviderErrorCode
): Extract<GenerationOutcome, { state: "failed" }> {
  return {
    state: "failed",
    failure: GENERATION_FAILURES[code],
    inputTokens: null,
    outputTokens: null,
  }
}
