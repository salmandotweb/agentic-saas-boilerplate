import { describe, expect, it } from "vitest"

import { AI_GENERATION_STATE } from "../constants/enums.js"
import { DEFAULT_MODEL_BINDING, MODEL_CHOICES } from "../constants/models.js"
import { newId } from "../types/ids.js"
import {
  AI_PROMPT_MAX_LENGTH,
  aiGenerationSchema,
  createAiGenerationSchema,
} from "./ai.js"

const GENERATION = {
  id: newId("gen"),
  workspace_id: newId("ws"),
  created_by: newId("usr"),
  model: DEFAULT_MODEL_BINDING,
  prompt: "Write a haiku about release day.",
  output: null,
  state: "queued",
  failure: null,
  input_tokens: null,
  output_tokens: null,
  created_at: "2026-09-21T10:00:00.000Z",
  completed_at: null,
} as const

describe("aiGenerationSchema (scope 07)", () => {
  it("reads a queued generation, and one in every state", () => {
    expect(aiGenerationSchema.parse(GENERATION)).toEqual(GENERATION)
    for (const state of AI_GENERATION_STATE) {
      expect(
        aiGenerationSchema.safeParse({ ...GENERATION, state }).success,
        state
      ).toBe(true)
    }
  })

  it("keeps the generation once its author is gone", () => {
    expect(
      aiGenerationSchema.safeParse({ ...GENERATION, created_by: null }).success
    ).toBe(true)
  })

  it("refuses another entity's id or a negative token count", () => {
    expect(
      aiGenerationSchema.safeParse({ ...GENERATION, id: newId("proj") }).success
    ).toBe(false)
    expect(
      aiGenerationSchema.safeParse({ ...GENERATION, input_tokens: -1 }).success
    ).toBe(false)
  })
})

describe("createAiGenerationSchema", () => {
  it("takes a prompt, trimmed, and a model the web offers", () => {
    expect(
      createAiGenerationSchema.parse({
        prompt: "  Summarise the release notes.  ",
        model: MODEL_CHOICES[1].binding,
      })
    ).toEqual({
      prompt: "Summarise the release notes.",
      model: MODEL_CHOICES[1].binding,
    })
    expect(createAiGenerationSchema.parse({ prompt: "Hi" })).toEqual({
      prompt: "Hi",
    })
  })

  it("refuses an empty prompt, a long one and a model it does not offer", () => {
    const refused = (body: unknown) =>
      createAiGenerationSchema.safeParse(body).error?.issues[0]?.message
    expect(refused({ prompt: "   " })).toBe("Write a prompt.")
    // The sentence spells the constant out; keep the two together.
    expect(AI_PROMPT_MAX_LENGTH).toBe(4_000)
    expect(refused({ prompt: "x".repeat(AI_PROMPT_MAX_LENGTH + 1) })).toBe(
      "Keep the prompt under 4,000 characters."
    )
    expect(
      createAiGenerationSchema.safeParse({
        prompt: "Hi",
        model: "anthropic:claude-2",
      }).success
    ).toBe(false)
    expect(
      createAiGenerationSchema.safeParse({ prompt: "Hi", extra: true }).success
    ).toBe(false)
  })
})
