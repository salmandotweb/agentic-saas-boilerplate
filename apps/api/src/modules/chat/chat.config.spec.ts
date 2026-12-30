import { MAX_STREAMED_OUTPUT_TOKENS } from "../ai/core/providers/provider-config.js"
import { chatConfig } from "./chat.config.js"

describe("chatConfig.maxOutputTokens", () => {
  // As `aiConfig.maxOutputTokens`: a step's stream past the transport's byte
  // cap is refused, and so is a request above a model's own output limit
  // (gpt-4.1's 32,768 is the lowest a stored conversation may name).
  it("asks for no more than one stream can carry, or a model will take", () => {
    expect(chatConfig.maxOutputTokens).toBeLessThanOrEqual(
      MAX_STREAMED_OUTPUT_TOKENS
    )
    expect(chatConfig.maxOutputTokens).toBeLessThanOrEqual(32_768)
  })
})
