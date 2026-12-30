import { Injectable } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import {
  MODEL_PROVIDER,
  type ModelProvider,
} from "@acme/shared/constants/enums"

import type { Env } from "../../config/env.js"

const providerKeys = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
} as const satisfies Record<ModelProvider, keyof Env>

/** The API reads only the signal; worker startup and health inspect key presence. */
@Injectable()
export class ProviderAvailability {
  constructor(private readonly config: ConfigService<Env, true>) {}

  isConfigured(provider: ModelProvider): boolean {
    return this.config
      .get("MODEL_PROVIDERS_CONFIGURED", { infer: true })
      .includes(provider)
  }

  keyPresence(): Record<ModelProvider, boolean> {
    return {
      anthropic: !!this.config.get(providerKeys.anthropic, { infer: true }),
      openai: !!this.config.get(providerKeys.openai, { infer: true }),
    }
  }

  assertWorkerKeys(): void {
    const present = this.keyPresence()
    const missing = MODEL_PROVIDER.filter(
      (provider) => this.isConfigured(provider) && !present[provider]
    )
    if (missing.length > 0) {
      throw new Error(
        `MODEL_PROVIDERS_CONFIGURED requires worker credentials: ${missing.map((provider) => providerKeys[provider]).join(", ")}`
      )
    }
  }
}
