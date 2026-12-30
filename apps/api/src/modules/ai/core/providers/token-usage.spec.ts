import type { TokenUsage } from "./ai-provider.js"
import { addTokenUsage, promptTokens, requestUsage } from "./token-usage.js"

const none = {
  inputTokens: 0,
  cachedInputTokens: 0,
  cacheWriteInputTokens: 0,
  outputTokens: 0,
}

describe("promptTokens", () => {
  it("counts every input token, whichever rate it is billed at, and no output", () => {
    expect(
      promptTokens({
        inputTokens: 1_000,
        cachedInputTokens: 4_000,
        cacheWriteInputTokens: 7_000,
        outputTokens: 900,
      })
    ).toBe(12_000)
  })
})

describe("requestUsage", () => {
  it("fills what a provider did not report with zero", () => {
    expect(requestUsage({})).toEqual({
      ...none,
      webSearchRequests: 0,
      longPrompt: none,
    })
    expect(
      requestUsage({ inputTokens: 3, outputTokens: 5, webSearchRequests: 2 })
    ).toEqual({
      ...none,
      inputTokens: 3,
      outputTokens: 5,
      webSearchRequests: 2,
      longPrompt: none,
    })
  })

  it("leaves a request at exactly the threshold out of the long-prompt share", () => {
    const usage = requestUsage(
      {
        inputTokens: 60_000,
        cachedInputTokens: 30_000,
        cacheWriteInputTokens: 10_000,
        outputTokens: 500,
      },
      100_000
    )
    expect(usage.longPrompt).toEqual(none)
  })

  it("puts the whole request in the share one token over, its output too", () => {
    const reported = {
      inputTokens: 60_001,
      cachedInputTokens: 30_000,
      cacheWriteInputTokens: 10_000,
      outputTokens: 500,
    }
    expect(requestUsage(reported, 100_000)).toEqual({
      ...reported,
      webSearchRequests: 0,
      longPrompt: reported,
    })
  })

  it("measures the prompt by its cache reads and writes as well", () => {
    // 1 uncached token: over only because the cached ones count.
    expect(
      requestUsage({ inputTokens: 1, cachedInputTokens: 100_000 }, 100_000)
        .longPrompt.cachedInputTokens
    ).toBe(100_000)
    expect(
      requestUsage({ inputTokens: 1, cacheWriteInputTokens: 100_000 }, 100_000)
        .longPrompt.cacheWriteInputTokens
    ).toBe(100_000)
    // Output is not part of the prompt.
    expect(
      requestUsage({ inputTokens: 100_000, outputTokens: 50_000 }, 100_000)
        .longPrompt
    ).toEqual(none)
  })

  it("has no long-prompt share for a model priced flat", () => {
    expect(
      requestUsage({ inputTokens: 900_000, outputTokens: 1 }).longPrompt
    ).toEqual(none)
  })

  it("never counts a search toward the share: a search is priced per request", () => {
    const usage = requestUsage(
      { inputTokens: 200_000, webSearchRequests: 3 },
      100_000
    )
    expect(usage.webSearchRequests).toBe(3)
    expect(usage.longPrompt).toEqual({ ...none, inputTokens: 200_000 })
  })
})

describe("addTokenUsage", () => {
  const short = requestUsage(
    { inputTokens: 10, cachedInputTokens: 20, outputTokens: 5 },
    100
  )
  const long = requestUsage(
    {
      inputTokens: 90,
      cacheWriteInputTokens: 40,
      outputTokens: 7,
      webSearchRequests: 1,
    },
    100
  )

  it("adds every category and the long-prompt share of each", () => {
    expect(addTokenUsage(short, long)).toEqual({
      inputTokens: 100,
      cachedInputTokens: 20,
      cacheWriteInputTokens: 40,
      outputTokens: 12,
      webSearchRequests: 1,
      longPrompt: {
        inputTokens: 90,
        cachedInputTokens: 0,
        cacheWriteInputTokens: 40,
        outputTokens: 7,
      },
    })
  })

  it("keeps the share of each request, not a tier for the total", () => {
    // Two requests under the threshold add up to a total over it: neither
    // was a long prompt, so none of the total is.
    const twice = addTokenUsage(short, short)!
    expect(promptTokens(twice)).toBe(60)
    expect(addTokenUsage(twice, twice)!.longPrompt).toEqual(none)
  })

  it("starts from nothing, and adds nothing for a step that reported none", () => {
    expect(addTokenUsage(null, null)).toBeNull()
    expect(addTokenUsage(null, long)).toEqual(long)
    expect(addTokenUsage(long, null)).toBe(long)
  })

  it("never shares an object with the step it started from", () => {
    const step: TokenUsage = requestUsage({ inputTokens: 200 }, 100)
    const total = addTokenUsage(null, step)!
    total.longPrompt.inputTokens = 0
    total.inputTokens = 0
    expect(step.inputTokens).toBe(200)
    expect(step.longPrompt.inputTokens).toBe(200)
  })
})
