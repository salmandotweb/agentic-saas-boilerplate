import type { ProviderEvent } from "./providers/ai-provider.js"
import { ProviderError } from "./providers/provider-error.js"
import { requestUsage } from "./providers/token-usage.js"
import {
  collectCompletion,
  GENERATION_FAILURES,
  outcomeOf,
  providerFailure,
} from "./generation.js"

async function* events(...list: ProviderEvent[]): AsyncIterable<ProviderEvent> {
  yield* list
}

const usage = requestUsage({
  inputTokens: 30,
  cachedInputTokens: 10,
  cacheWriteInputTokens: 5,
  outputTokens: 12,
})

describe("collectCompletion", () => {
  it("joins the text in order and takes the usage the call finished with", async () => {
    await expect(
      collectCompletion(
        events(
          { type: "usage", usage: { ...usage, outputTokens: 1 } },
          { type: "text", delta: "Hello" },
          { type: "text", delta: ",\nworld" },
          { type: "usage", usage: { ...usage, outputTokens: 7 } },
          { type: "done", stopReason: "end_turn", usage }
        )
      )
    ).resolves.toEqual({
      text: "Hello,\nworld",
      stopReason: "end_turn",
      // Every part of the prompt: uncached, read from the cache, written to it.
      inputTokens: 45,
      outputTokens: 12,
      usage,
    })
  })

  it("refuses a stream that ended before it finished, as retryable", async () => {
    await expect(
      collectCompletion(events({ type: "text", delta: "Half an ans" }))
    ).rejects.toMatchObject({ code: "invalid_response", retryable: true })
  })

  it("passes a provider's failure through as it was thrown", async () => {
    const failure = new ProviderError("rate_limited", true)
    async function* failed(): AsyncIterable<ProviderEvent> {
      yield { type: "text", delta: "Hel" }
      throw failure
    }
    await expect(collectCompletion(failed())).rejects.toBe(failure)
  })
})

describe("outcomeOf", () => {
  const finished = {
    text: "Welcome aboard.",
    inputTokens: 40,
    outputTokens: 12,
  }

  it("keeps an answer whole, the one the output cap cut short included", () => {
    for (const stopReason of ["end_turn", "max_tokens"] as const) {
      expect(outcomeOf({ ...finished, stopReason })).toEqual({
        state: "succeeded",
        output: "Welcome aboard.",
        inputTokens: 40,
        outputTokens: 12,
      })
    }
  })

  it("fails a refusal and an empty answer, keeping the usage billed", () => {
    expect(outcomeOf({ ...finished, stopReason: "refusal" })).toEqual({
      state: "failed",
      failure: GENERATION_FAILURES.refusal,
      inputTokens: 40,
      outputTokens: 12,
    })
    expect(
      outcomeOf({ ...finished, text: " \n ", stopReason: "end_turn" })
    ).toEqual({
      state: "failed",
      failure: GENERATION_FAILURES.empty,
      inputTokens: 40,
      outputTokens: 12,
    })
  })
})

describe("providerFailure", () => {
  it("words every provider failure for the reader, never with the provider's own message", () => {
    for (const code of [
      "unavailable",
      "aborted",
      "timeout",
      "rate_limited",
      "authentication",
      "invalid_request",
      "context_too_large",
      "transport",
      "invalid_response",
    ] as const) {
      const outcome = providerFailure(code)
      expect(outcome).toEqual({
        state: "failed",
        failure: GENERATION_FAILURES[code],
        inputTokens: null,
        outputTokens: null,
      })
      expect(outcome.failure).not.toContain(
        new ProviderError(code, false).message
      )
      // One or two short sentences a reader can act on.
      expect(outcome.failure).toMatch(/^[A-Z][^]*\.$/)
      expect(outcome.failure.length).toBeLessThanOrEqual(120)
    }
  })

  it("words a generation that never reached a worker for the reader too", () => {
    expect(GENERATION_FAILURES.notStarted).toMatch(/^[A-Z][^]*Try again\.$/)
    expect(GENERATION_FAILURES.notStarted.length).toBeLessThanOrEqual(120)
  })
})
