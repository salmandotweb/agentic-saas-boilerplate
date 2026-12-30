import { ConfigService } from "@nestjs/config"

import { type Env, validateEnv } from "../../config/env.js"

import { ProviderAvailability } from "./provider-availability.js"

function availability(values: Record<string, unknown> = {}) {
  const config = new ConfigService<Env, true>(
    validateEnv({
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://localhost/acme",
      ...values,
    })
  )
  return { config, providers: new ProviderAvailability(config) }
}

describe("ProviderAvailability", () => {
  it("uses only the non-secret signal for the API's availability decision", () => {
    const { config, providers } = availability({
      MODEL_PROVIDERS_CONFIGURED: "anthropic",
      OPENAI_API_KEY: "unlisted-key",
    })
    const read = vi.spyOn(config, "get")

    expect(providers.isConfigured("anthropic")).toBe(true)
    expect(providers.isConfigured("openai")).toBe(false)
    expect(
      read.mock.calls.every(([key]) => key === "MODEL_PROVIDERS_CONFIGURED")
    ).toBe(true)
  })

  it("allows a worker without providers when none are declared", () => {
    const { providers } = availability()

    expect(() => providers.assertWorkerKeys()).not.toThrow()
    expect(providers.keyPresence()).toEqual({ anthropic: false, openai: false })
  })

  it("allows a deployment with only one vendor", () => {
    const { providers } = availability({
      MODEL_PROVIDERS_CONFIGURED: "openai",
      OPENAI_API_KEY: "worker-secret",
    })

    expect(() => providers.assertWorkerKeys()).not.toThrow()
    expect(providers.keyPresence()).toEqual({ anthropic: false, openai: true })
    expect(JSON.stringify(providers.keyPresence())).not.toContain(
      "worker-secret"
    )
  })

  it.each([
    ["anthropic", "ANTHROPIC_API_KEY"],
    ["openai", "OPENAI_API_KEY"],
  ])(
    "refuses worker startup when declared %s has no credential",
    (provider, key) => {
      const { providers } = availability({
        MODEL_PROVIDERS_CONFIGURED: provider,
      })

      expect(() => providers.assertWorkerKeys()).toThrow(key)
    }
  )

  it("identifies all missing credentials without including another provider's secret", () => {
    const { providers } = availability({
      MODEL_PROVIDERS_CONFIGURED: "anthropic,openai",
      OPENAI_API_KEY: "worker-secret",
    })

    expect(() => providers.assertWorkerKeys()).toThrow("ANTHROPIC_API_KEY")
    expect(() => providers.assertWorkerKeys()).not.toThrow("worker-secret")
  })
})
