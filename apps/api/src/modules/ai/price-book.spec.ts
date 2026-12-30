import { MODEL_CHOICES, parseModelBinding } from "@acme/shared/constants"

import type { TokenUsage } from "./core/providers/ai-provider.js"
import {
  FALLBACK_CONTEXT_WINDOW,
  providerContextWindow,
} from "./core/providers/provider-config.js"
import { addTokenUsage, requestUsage } from "./core/providers/token-usage.js"
import {
  longPromptThreshold,
  priceBook,
  priceBookSources,
  priceBookVersion,
  priceUsage,
} from "./price-book.js"

const zero: TokenUsage = requestUsage({})

const HAIKU = "anthropic:claude-haiku-5-5"
const SOL = "openai:gpt-6.2-sol"
const HAIKU_THRESHOLD = 100_000
const SOL_THRESHOLD = 272_000

describe("the price book", () => {
  // The web offers these as they are; a model a Member can choose and the
  // book cannot price, or whose window is the unknown-model fallback, is a
  // row someone forgot.
  it("prices every model the web offers and knows its context window", () => {
    for (const { binding } of MODEL_CHOICES) {
      expect(priceUsage(binding, zero), binding).toEqual({
        costCents: 0,
        priced: true,
      })
      const parts = parseModelBinding(binding)
      expect(parts, binding).not.toBeNull()
      expect(providerContextWindow(parts!.model), binding).toBeGreaterThan(
        FALLBACK_CONTEXT_WINDOW
      )
    }
  })

  it("keeps every rate and threshold a whole number, and says when and where it was checked", () => {
    expect(priceBookVersion).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    for (const source of Object.values(priceBookSources)) {
      expect(source).toMatch(/^https:\/\//)
    }
    for (const price of Object.values(priceBook.models)) {
      const { longPrompt, ...base } = price as typeof price & {
        longPrompt?: Record<string, number>
      }
      for (const rate of [
        ...Object.values(base),
        ...Object.values(longPrompt ?? {}),
      ]) {
        expect(Number.isSafeInteger(rate) && rate >= 0).toBe(true)
      }
    }
  })

  it("names the long-prompt threshold of the models priced by prompt length, and of no other", () => {
    expect(longPromptThreshold("anthropic", "claude-haiku-5-5")).toBe(
      HAIKU_THRESHOLD
    )
    expect(longPromptThreshold("openai", "gpt-6.2-sol")).toBe(SOL_THRESHOLD)
    for (const [provider, model] of [
      ["anthropic", "claude-opus-5-6"],
      ["anthropic", "claude-future"],
      ["openai", "gpt-4.1"],
      ["openai", "__proto__"],
      ["openai", "toString"],
    ] as const) {
      expect(longPromptThreshold(provider, model)).toBeUndefined()
    }
  })
})

describe("priceUsage", () => {
  it("prices uncached input, cache reads, cache writes, output and searches separately", () => {
    expect(
      priceUsage(
        "anthropic:claude-sonnet-5-6",
        requestUsage({
          inputTokens: 1_000_000,
          cachedInputTokens: 1_000_000,
          outputTokens: 1_000_000,
          webSearchRequests: 2,
        })
      )
    ).toEqual({ costCents: 1212, priced: true })
    expect(
      priceUsage(
        SOL,
        requestUsage({
          inputTokens: 1_000_000,
          cachedInputTokens: 1_000_000,
          cacheWriteInputTokens: 1_000_000,
          outputTokens: 1_000_000,
          webSearchRequests: 1,
        })
      )
    ).toEqual({ costCents: 1461, priced: true })
  })

  it("rounds the accumulated attempt once instead of rounding each call", () => {
    const model = "anthropic:claude-sonnet-5-6"
    const call = { ...zero, inputTokens: 1 }
    expect(priceUsage(model, call).costCents).toBe(1)
    expect(priceUsage(model, { ...zero, inputTokens: 2 }).costCents).toBe(1)
    expect(priceUsage(model, { ...zero, inputTokens: 5000 }).costCents).toBe(1)
    expect(priceUsage(model, { ...zero, inputTokens: 5001 }).costCents).toBe(2)
  })

  it("distinguishes known zero usage from an unpriced model", () => {
    expect(priceUsage(SOL, zero)).toEqual({ costCents: 0, priced: true })
    for (const model of [
      "openai:future-model",
      "openai:gpt-6-sol",
      "anthropic:claude-sonnet-5-future",
      "__proto__",
      "toString",
      "gpt-6.2-sol",
    ]) {
      expect(
        priceUsage(model, { ...zero, inputTokens: 100, webSearchRequests: 1 })
      ).toEqual({ costCents: 0, priced: false })
    }
  })

  it("uses the attempt's snapshotted model and search rates", () => {
    const snapshot = {
      models: {
        "openai:retired-model": {
          inputCentsPerMillion: 100,
          cachedInputCentsPerMillion: 20,
          outputCentsPerMillion: 300,
        },
      },
      providers: {
        anthropic: { webSearchCentsPerRequest: 2 },
        openai: { webSearchCentsPerRequest: 3 },
      },
    }
    const usage = requestUsage({
      inputTokens: 1_000_000,
      cachedInputTokens: 1_000_000,
      outputTokens: 1_000_000,
      webSearchRequests: 2,
    })
    expect(priceUsage("openai:retired-model", usage, snapshot)).toEqual({
      costCents: 426,
      priced: true,
    })
    // A share decided against another book's threshold is still part of the
    // usage: a book with one tier prices all of it at that tier.
    expect(
      priceUsage(
        "openai:retired-model",
        { ...usage, longPrompt: requestUsage(usage, 0).longPrompt },
        snapshot
      )
    ).toEqual({ costCents: 426, priced: true })
    expect(priceUsage(SOL, zero, snapshot)).toEqual({
      costCents: 0,
      priced: false,
    })
  })

  it.each([-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
    "rejects invalid snapshotted rates %s",
    (rate) => {
      const price = priceBook.models[SOL]
      for (const invalid of [
        { ...price, outputCentsPerMillion: rate },
        { ...price, cacheWriteCentsPerMillion: rate },
        {
          ...price,
          longPrompt: { ...price.longPrompt, inputCentsPerMillion: rate },
        },
        {
          ...price,
          longPrompt: { ...price.longPrompt, thresholdTokens: rate },
        },
      ]) {
        expect(() =>
          priceUsage(SOL, zero, { ...priceBook, models: { [SOL]: invalid } })
        ).toThrow(RangeError)
      }
    }
  )

  it("does not lose precision before rounding large token counts", () => {
    const inputTokens = Number.MAX_SAFE_INTEGER
    const expected = Number(
      (BigInt(inputTokens) * 200n + 999_999n) / 1_000_000n
    )
    expect(priceUsage(SOL, { ...zero, inputTokens })).toEqual({
      costCents: expected,
      priced: true,
    })
  })

  it.each([-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
    "rejects invalid accounting counts %s",
    (count) => {
      for (const usage of [
        { ...zero, inputTokens: count },
        { ...zero, cacheWriteInputTokens: count },
        { ...zero, webSearchRequests: count },
        { ...zero, longPrompt: { ...zero.longPrompt, outputTokens: count } },
      ]) {
        expect(() => priceUsage(SOL, usage)).toThrow(RangeError)
      }
    }
  )

  it("rejects a long-prompt share larger than the usage it is a share of", () => {
    expect(() =>
      priceUsage(SOL, {
        ...zero,
        inputTokens: 10,
        longPrompt: { ...zero.longPrompt, inputTokens: 11 },
      })
    ).toThrow(RangeError)
  })

  it("prices verified aliases consistently", () => {
    const usage = { ...zero, inputTokens: 5000, outputTokens: 1000 }
    // Retiring 2027-01-14 with the rest of the gpt-4.1 rows.
    expect(priceUsage("openai:gpt-4.1-2025-04-14", usage)).toEqual(
      priceUsage("openai:gpt-4.1", usage)
    )
  })

  describe("a model priced by prompt length", () => {
    // A request's prompt is every input token: uncached, cache reads and
    // cache writes. The adapter decides the tier per request; here it is
    // decided the same way, against the book's own threshold.
    const haiku = (reported: Parameters<typeof requestUsage>[0]) =>
      requestUsage(
        reported,
        longPromptThreshold("anthropic", "claude-haiku-5-5")
      )
    const sol = (reported: Parameters<typeof requestUsage>[0]) =>
      requestUsage(reported, longPromptThreshold("openai", "gpt-6.2-sol"))

    it("prices a prompt of exactly the threshold at the lower tier", () => {
      const atThreshold = haiku({
        inputTokens: 70_000,
        cachedInputTokens: 30_000,
        outputTokens: 10_000,
      })
      expect(atThreshold.longPrompt).toEqual(zero.longPrompt)
      // 70,000 × 10 + 30,000 × 1 + 10,000 × 50 = 1,230,000 millionths.
      expect(priceUsage(HAIKU, atThreshold)).toEqual({
        costCents: 2,
        priced: true,
      })

      const solAtThreshold = sol({
        inputTokens: 200_000,
        cachedInputTokens: 60_000,
        cacheWriteInputTokens: 12_000,
        outputTokens: 100_000,
      })
      expect(solAtThreshold.longPrompt).toEqual(zero.longPrompt)
      // 200,000 × 200 + 60,000 × 10 + 12,000 × 250 + 100,000 × 1,000
      // = 143,600,000 millionths.
      expect(priceUsage(SOL, solAtThreshold)).toEqual({
        costCents: 144,
        priced: true,
      })
    })

    it("prices the whole request at the higher tier one token over, its output too", () => {
      const over = haiku({
        inputTokens: 70_001,
        cachedInputTokens: 30_000,
        outputTokens: 10_000,
      })
      expect(over.longPrompt).toEqual({
        inputTokens: 70_001,
        cachedInputTokens: 30_000,
        cacheWriteInputTokens: 0,
        outputTokens: 10_000,
      })
      // 70,001 × 50 + 30,000 × 5 + 10,000 × 250 = 6,150,050 millionths.
      expect(priceUsage(HAIKU, over)).toEqual({ costCents: 7, priced: true })

      const solOver = sol({
        inputTokens: 200_001,
        cachedInputTokens: 60_000,
        cacheWriteInputTokens: 12_000,
        outputTokens: 100_000,
      })
      // 200,001 × 400 + 60,000 × 20 + 12,000 × 500 + 100,000 × 1,500
      // = 237,200,400 millionths.
      expect(priceUsage(SOL, solOver)).toEqual({ costCents: 238, priced: true })
    })

    it("prices an attempt that mixed short and long requests exactly, rounding once", () => {
      const short = sol({
        inputTokens: 1_000,
        cachedInputTokens: 4_000,
        cacheWriteInputTokens: 7_000,
        outputTokens: 500,
      })
      const long = sol({ inputTokens: 280_000, outputTokens: 1_000 })
      // Short: 1,000 × 200 + 4,000 × 10 + 7,000 × 250 + 500 × 1,000
      // = 2,490,000. Long: 280,000 × 400 + 1,000 × 1,500 = 113,500,000.
      expect(priceUsage(SOL, short).costCents).toBe(3)
      expect(priceUsage(SOL, long).costCents).toBe(114)
      const attempt = addTokenUsage(addTokenUsage(null, short), long)!
      expect(attempt).toEqual({
        inputTokens: 281_000,
        cachedInputTokens: 4_000,
        cacheWriteInputTokens: 7_000,
        outputTokens: 1_500,
        webSearchRequests: 0,
        longPrompt: {
          inputTokens: 280_000,
          cachedInputTokens: 0,
          cacheWriteInputTokens: 0,
          outputTokens: 1_000,
        },
      })
      // 115,990,000 millionths: 116, not the 117 of two rounded calls, and
      // neither tier applied to all of it (60 at the short, 119 at the long).
      expect(priceUsage(SOL, attempt)).toEqual({ costCents: 116, priced: true })
      // The order the requests ran in does not matter.
      expect(
        priceUsage(SOL, addTokenUsage(addTokenUsage(null, long), short)!)
      ).toEqual({ costCents: 116, priced: true })
    })

    it("does not price a retry's short request at the long request's tier", () => {
      const first = haiku({ inputTokens: 150_000, outputTokens: 2_000 })
      const retry = haiku({ inputTokens: 90_000, outputTokens: 2_000 })
      // 150,000 × 50 + 2,000 × 250 + 90,000 × 10 + 2,000 × 50 = 9,000,000.
      expect(priceUsage(HAIKU, addTokenUsage(first, retry)!)).toEqual({
        costCents: 9,
        priced: true,
      })
    })
  })

  it("returns cache writes unpriced for a model with no cache-write rate", () => {
    // The Anthropic adapter sends no cache breakpoint, so this is usage it
    // never reports; the book still refuses to guess a rate for it.
    expect(
      priceUsage(
        "anthropic:claude-opus-5-6",
        requestUsage({ inputTokens: 10, cacheWriteInputTokens: 1 })
      )
    ).toEqual({ costCents: 0, priced: false })
    expect(
      priceUsage(SOL, requestUsage({ cacheWriteInputTokens: 1_000_000 }))
    ).toEqual({ costCents: 250, priced: true })
  })
})
