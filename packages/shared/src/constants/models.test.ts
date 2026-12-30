import { describe, expect, it } from "vitest"

import { MODEL_PROVIDER } from "./enums.js"
import {
  DEFAULT_MODEL_BINDING,
  MODEL_CHOICES,
  formatModelBinding,
  parseModelBinding,
} from "./models.js"

describe("model bindings", () => {
  it("round-trips a provider and a model id", () => {
    const binding = formatModelBinding("anthropic", "claude-opus-5-6")
    expect(binding).toBe("anthropic:claude-opus-5-6")
    expect(parseModelBinding(binding)).toEqual({
      provider: "anthropic",
      model: "claude-opus-5-6",
    })
  })

  it("keeps a colon inside the vendor's own model id", () => {
    expect(parseModelBinding("openai:gpt-6.2-sol:preview")).toEqual({
      provider: "openai",
      model: "gpt-6.2-sol:preview",
    })
  })

  it("trims the model id on the way in and on the way out", () => {
    expect(formatModelBinding("openai", " gpt-6.2-sol ")).toBe(
      "openai:gpt-6.2-sol"
    )
    expect(parseModelBinding("openai: gpt-6.2-sol ")).toEqual({
      provider: "openai",
      model: "gpt-6.2-sol",
    })
  })

  it("refuses a provider we have no adapter for", () => {
    expect(parseModelBinding("acme:acme-1")).toBeNull()
  })

  it("refuses a string that is not a binding at all", () => {
    for (const value of ["claude-opus-5-6", "anthropic:", "anthropic:  ", ""]) {
      expect(parseModelBinding(value), value).toBeNull()
    }
  })
})

describe("MODEL_CHOICES", () => {
  it("offers the default first", () => {
    expect(MODEL_CHOICES[0].binding).toBe(DEFAULT_MODEL_BINDING)
  })

  // The web offers these as they are, so each has to be a binding the API
  // can read back to a provider it has.
  it("offers each binding once, each one a provider can serve", () => {
    const bindings = MODEL_CHOICES.map((choice) => choice.binding)
    expect(new Set(bindings).size).toBe(bindings.length)
    for (const binding of bindings) {
      const parts = parseModelBinding(binding)
      expect(MODEL_PROVIDER, binding).toContain(parts?.provider)
      expect(parts && formatModelBinding(parts.provider, parts.model)).toBe(
        binding
      )
    }
  })
})
