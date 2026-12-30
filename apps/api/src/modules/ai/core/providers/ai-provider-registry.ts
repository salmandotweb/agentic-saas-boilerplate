import { parseModelBinding } from "@acme/shared/constants"
import type { ModelProvider } from "@acme/shared/constants/enums"

import type { AiProvider } from "./ai-provider.js"
import { ProviderError } from "./provider-error.js"

/** Credentials stay in the worker's composition root; the registry knows only adapters. */
export class AiProviderRegistry {
  private readonly providers = new Map<ModelProvider, AiProvider>()

  constructor(providers: readonly AiProvider[]) {
    for (const provider of providers) {
      if (this.providers.has(provider.key)) {
        throw new Error(`Duplicate model provider: ${provider.key}`)
      }
      this.providers.set(provider.key, provider)
    }
  }

  /** The adapter for a `provider:model` binding, and the model id it sends. */
  resolve(modelBinding: string): {
    provider: AiProvider
    model: string
  } {
    const binding = parseModelBinding(modelBinding)
    if (!binding) throw new ProviderError("invalid_request", false)
    const provider = this.providers.get(binding.provider)
    if (!provider) throw new ProviderError("unavailable", false)
    return { provider, model: binding.model }
  }
}
