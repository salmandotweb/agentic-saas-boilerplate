import { parseModelBinding } from "@acme/shared/constants"
import type { ModelProvider } from "@acme/shared/constants/enums"

import type { TokenCounts, TokenUsage } from "./core/providers/ai-provider.js"

/** One set of rates, in whole cents per million tokens. */
interface TokenRates {
  inputCentsPerMillion: number
  cachedInputCentsPerMillion: number
  /** Only where the vendor bills a cache write the request did not ask for. */
  cacheWriteCentsPerMillion?: number
  outputCentsPerMillion: number
}

interface ModelPrice extends TokenRates {
  /**
   * A request whose prompt — every input token, cache reads and writes
   * included — is over `thresholdTokens` is billed whole at these rates, its
   * output too. A prompt of exactly the threshold is still billed at the
   * rates above.
   */
  longPrompt?: Readonly<TokenRates & { thresholdTokens: number }>
}

export interface PriceBook {
  models: Readonly<Record<string, Readonly<ModelPrice>>>
  providers: Readonly<
    Record<ModelProvider, { readonly webSearchCentsPerRequest: number }>
  >
}

/** Date these standard, global-routing rates were checked against vendor docs. */
export const priceBookVersion = "2026-12-30"
/**
 * Where each rate, threshold and retirement date below was read. Architecture
 * 10 § Keeping the model list current says when to read them again.
 */
export const priceBookSources = {
  anthropic: "https://platform.claude.com/docs/en/about-claude/pricing",
  anthropicDeprecations:
    "https://platform.claude.com/docs/en/about-claude/model-deprecations",
  openai: "https://developers.openai.com/api/docs/pricing",
  openaiDeprecations: "https://developers.openai.com/api/docs/deprecations",
  openaiPromptCaching:
    "https://developers.openai.com/api/docs/guides/prompt-caching",
  gpt62Sol: "https://developers.openai.com/api/docs/models/gpt-6.2-sol",
} as const

const opus56 = {
  inputCentsPerMillion: 400,
  cachedInputCentsPerMillion: 20,
  outputCentsPerMillion: 2000,
} as const
const sonnet56 = {
  inputCentsPerMillion: 200,
  cachedInputCentsPerMillion: 10,
  outputCentsPerMillion: 1000,
} as const
const gpt41 = {
  inputCentsPerMillion: 200,
  cachedInputCentsPerMillion: 50,
  outputCentsPerMillion: 800,
} as const
const gpt41Mini = {
  inputCentsPerMillion: 40,
  cachedInputCentsPerMillion: 10,
  outputCentsPerMillion: 160,
} as const

/**
 * The only price table. Exact bindings only: never guess a new model's rate by
 * prefix. We request standard global inference; batch, priority and regional
 * rates are not here. Native search is charged only from the provider's
 * reported request count.
 *
 * Long prompts. Claude Haiku 5.5 and the GPT-6 family price a request by its
 * prompt length: over the threshold, the whole request is billed at
 * `longPrompt`. The tier belongs to one provider request, so the adapters
 * decide it and `TokenUsage.longPrompt` carries the share.
 *
 * Cache writes. GPT-5.6 and later write a prompt cache without the request
 * asking (implicit mode, 30-minute lifetime) and bill those tokens at their
 * own rate, so `gpt-6.2-sol` has `cacheWriteCentsPerMillion` and `openai.ts`
 * reports `cacheWriteInputTokens`. Claude writes a cache only where a request
 * marks a `cache_control` breakpoint, and `anthropic.ts` sends none, so no
 * Claude entry has a write rate: add one — per lifetime, they are priced
 * apart — in the change that starts sending breakpoints. Usage with cache
 * writes for a model that has no write rate comes back unpriced, never
 * guessed.
 */
export const priceBook = {
  models: {
    "anthropic:claude-opus-5-6": opus56,
    "anthropic:claude-opus-5-5": opus56,
    "anthropic:claude-opus-5": {
      inputCentsPerMillion: 500,
      cachedInputCentsPerMillion: 50,
      outputCentsPerMillion: 2500,
    },
    "anthropic:claude-sonnet-5-6": sonnet56,
    "anthropic:claude-sonnet-5-5": sonnet56,
    "anthropic:claude-sonnet-5": {
      inputCentsPerMillion: 200,
      cachedInputCentsPerMillion: 20,
      outputCentsPerMillion: 1000,
    },
    "anthropic:claude-sonnet-4-6": {
      inputCentsPerMillion: 300,
      cachedInputCentsPerMillion: 30,
      outputCentsPerMillion: 1500,
    },
    "anthropic:claude-haiku-5-5": {
      inputCentsPerMillion: 10,
      cachedInputCentsPerMillion: 1,
      outputCentsPerMillion: 50,
      longPrompt: {
        thresholdTokens: 100_000,
        inputCentsPerMillion: 50,
        cachedInputCentsPerMillion: 5,
        outputCentsPerMillion: 250,
      },
    },
    "anthropic:claude-haiku-4-5": {
      inputCentsPerMillion: 100,
      cachedInputCentsPerMillion: 10,
      outputCentsPerMillion: 500,
    },
    "openai:gpt-6.2-sol": {
      inputCentsPerMillion: 200,
      cachedInputCentsPerMillion: 10,
      cacheWriteCentsPerMillion: 250,
      outputCentsPerMillion: 1000,
      longPrompt: {
        thresholdTokens: 272_000,
        inputCentsPerMillion: 400,
        cachedInputCentsPerMillion: 20,
        cacheWriteCentsPerMillion: 500,
        outputCentsPerMillion: 1500,
      },
    },
    // No longer offered. OpenAI shuts these four ids down on 2027-01-14;
    // the rows price what a stored conversation still runs until then.
    // Delete them, and their `provider-config.ts` entries, after that date.
    "openai:gpt-4.1": gpt41,
    "openai:gpt-4.1-2025-04-14": gpt41,
    "openai:gpt-4.1-mini": gpt41Mini,
    "openai:gpt-4.1-mini-2025-04-14": gpt41Mini,
  },
  providers: {
    anthropic: { webSearchCentsPerRequest: 1 },
    openai: { webSearchCentsPerRequest: 1 },
  },
} as const satisfies PriceBook

function unpriced(): { costCents: number; priced: boolean } {
  return { costCents: 0, priced: false }
}

function owned<T>(record: Readonly<Record<string, T>>, key: string) {
  return Object.hasOwn(record, key) ? record[key] : undefined
}

/**
 * The prompt length over which one request to this model is billed whole at
 * its long-prompt rates; undefined for a model priced flat or not priced. An
 * adapter reads it once per request to fill `TokenUsage.longPrompt`.
 */
export function longPromptThreshold(
  provider: ModelProvider,
  model: string,
  book: PriceBook = priceBook
): number | undefined {
  return owned(book.models, `${provider}:${model}`)?.longPrompt?.thresholdTokens
}

function counts(usage: TokenCounts): readonly number[] {
  return [
    usage.inputTokens,
    usage.cachedInputTokens,
    usage.cacheWriteInputTokens,
    usage.outputTokens,
  ]
}

function rates(rate: TokenRates): readonly (number | undefined)[] {
  return [
    rate.inputCentsPerMillion,
    rate.cachedInputCentsPerMillion,
    rate.cacheWriteCentsPerMillion,
    rate.outputCentsPerMillion,
  ]
}

function exact(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0
}

/**
 * Call with the attempt's accumulated usage (`addTokenUsage`), including
 * every completed retry; never add separately rounded calls. Each request's
 * tier was fixed when it ran and travels in `usage.longPrompt`, so the tokens
 * outside that share take the model's rates and the share takes its
 * long-prompt rates. BigInt keeps fractional-cent arithmetic exact, then
 * rounds upward once at the attempt boundary.
 *
 * `priced: false` means the book cannot price this exactly: an unknown
 * binding, or cache-write tokens for a model with no write rate.
 */
export function priceUsage(
  model: string,
  usage: TokenUsage,
  book: PriceBook = priceBook
): { costCents: number; priced: boolean } {
  const total = counts(usage)
  const long = counts(usage.longPrompt)
  if (![...total, ...long, usage.webSearchRequests].every(exact)) {
    throw new RangeError("Token usage must contain nonnegative safe integers.")
  }
  if (long.some((value, index) => value > total[index]!)) {
    throw new RangeError(
      "The long-prompt share cannot exceed the usage it is part of."
    )
  }
  const binding = parseModelBinding(model)
  const rate = owned(book.models, model)
  if (!binding || !rate) return unpriced()
  // A snapshot with no second tier prices the share at the one it has.
  const longRate = rate.longPrompt ?? rate
  const baseRates = rates(rate)
  const longRates = rates(longRate)
  const searchRate = book.providers[binding.provider].webSearchCentsPerRequest
  if (
    ![
      ...baseRates,
      ...longRates,
      rate.longPrompt?.thresholdTokens,
      searchRate,
    ].every((value) => value === undefined || exact(value))
  ) {
    throw new RangeError("Price rates must contain nonnegative safe integers.")
  }
  const million = 1_000_000n
  let weighted = BigInt(usage.webSearchRequests) * BigInt(searchRate) * million
  for (const [index, tokens] of total.entries()) {
    const share = long[index]!
    const baseRate = baseRates[index]
    const shareRate = longRates[index]
    // Tokens in a category the model has no rate for: unpriced, not guessed.
    if (
      (tokens - share > 0 && baseRate === undefined) ||
      (share > 0 && shareRate === undefined)
    ) {
      return unpriced()
    }
    weighted +=
      BigInt(tokens - share) * BigInt(baseRate ?? 0) +
      BigInt(share) * BigInt(shareRate ?? 0)
  }
  const cents = (weighted + million - 1n) / million
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError(
      "The priced usage exceeds the supported integer range."
    )
  }
  return { costCents: Number(cents), priced: true }
}
