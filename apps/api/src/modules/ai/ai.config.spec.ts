import { aiConfig } from "./ai.config.js"
import { MAX_STREAMED_OUTPUT_TOKENS } from "./core/providers/provider-config.js"

describe("aiConfig.maxOutputTokens", () => {
  // The transport refuses a stream past its byte cap, and a refused stream
  // is an answer paid for and never shown. A cap raised past what a stream
  // can carry needs `outboundHttpConfig.streamMaxResponseBytes` raised first.
  it("asks for no more than one stream can carry", () => {
    expect(aiConfig.maxOutputTokens).toBeLessThanOrEqual(
      MAX_STREAMED_OUTPUT_TOKENS
    )
  })

  // gpt-4.1, which a stored generation may still name until OpenAI shuts it
  // down on 2027-01-14, takes at most 32,768 output tokens; every other
  // model the price book knows takes 64,000 or more. A request above a
  // model's own limit is refused.
  it("stays under the lowest output limit of a model a stored row may name", () => {
    expect(aiConfig.maxOutputTokens).toBeLessThanOrEqual(32_768)
  })
})
