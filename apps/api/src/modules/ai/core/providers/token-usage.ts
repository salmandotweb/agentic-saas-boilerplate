import type { TokenCounts, TokenUsage } from "./ai-provider.js"

const NO_TOKENS: TokenCounts = {
  inputTokens: 0,
  cachedInputTokens: 0,
  cacheWriteInputTokens: 0,
  outputTokens: 0,
}

function counts(usage: TokenCounts): TokenCounts {
  return {
    inputTokens: usage.inputTokens,
    cachedInputTokens: usage.cachedInputTokens,
    cacheWriteInputTokens: usage.cacheWriteInputTokens,
    outputTokens: usage.outputTokens,
  }
}

function sum(left: TokenCounts, right: TokenCounts): TokenCounts {
  return {
    inputTokens: left.inputTokens + right.inputTokens,
    cachedInputTokens: left.cachedInputTokens + right.cachedInputTokens,
    cacheWriteInputTokens:
      left.cacheWriteInputTokens + right.cacheWriteInputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
  }
}

/**
 * A prompt's length as both vendors measure it for pricing and as a row
 * stores it: every input token, whichever rate it is billed at.
 */
export function promptTokens(usage: TokenCounts): number {
  return (
    usage.inputTokens + usage.cachedInputTokens + usage.cacheWriteInputTokens
  )
}

/**
 * One provider request's usage, with its long-prompt share decided here and
 * nowhere else: a request whose prompt is over the model's threshold is
 * billed whole at the long rates — its output too — and one at the threshold
 * or under it not at all. `longPromptThreshold` is the price book's
 * (`longPromptThreshold()`); undefined for a model priced flat or not priced.
 */
export function requestUsage(
  reported: Partial<TokenCounts> & { webSearchRequests?: number },
  longPromptThreshold?: number
): TokenUsage {
  const request = counts({ ...NO_TOKENS, ...reported })
  const long =
    longPromptThreshold !== undefined &&
    promptTokens(request) > longPromptThreshold
  return {
    ...request,
    webSearchRequests: reported.webSearchRequests ?? 0,
    longPrompt: long ? { ...request } : { ...NO_TOKENS },
  }
}

/**
 * Adds one request's usage to a running total, every category and the
 * long-prompt share with it, so the total prices exactly (`priceUsage`).
 * Null in, null out: a step that reported nothing adds nothing.
 */
export function addTokenUsage(
  total: TokenUsage | null,
  step: TokenUsage | null
): TokenUsage | null {
  if (!step) return total
  if (!total) return { ...step, longPrompt: { ...step.longPrompt } }
  return {
    ...sum(total, step),
    webSearchRequests: total.webSearchRequests + step.webSearchRequests,
    longPrompt: sum(total.longPrompt, step.longPrompt),
  }
}
