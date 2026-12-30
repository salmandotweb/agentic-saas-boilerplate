import { Module } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"

import { OutboundHttpModule } from "../../common/http/outbound-http.module.js"
import { OutboundHttp } from "../../common/http/outbound-http.js"
import type { Env } from "../../config/env.js"
import type { AiProvider } from "./core/providers/ai-provider.js"
import { AiProviderRegistry } from "./core/providers/ai-provider-registry.js"
import { AnthropicProvider } from "./core/providers/anthropic.js"
import { OpenAiProvider } from "./core/providers/openai.js"

/** Imported only by the worker; the HTTP API has no credential-bearing adapters. */
@Module({
  imports: [OutboundHttpModule],
  providers: [
    {
      provide: AiProviderRegistry,
      inject: [OutboundHttp, ConfigService],
      useFactory: (
        transport: OutboundHttp,
        config: ConfigService<Env, true>
      ) => {
        const timeout = config.get("AI_PROVIDER_TIMEOUT_MS", { infer: true })
        const anthropic = config.get("ANTHROPIC_API_KEY", { infer: true })
        const openai = config.get("OPENAI_API_KEY", { infer: true })
        const providers: AiProvider[] = []
        if (anthropic)
          providers.push(new AnthropicProvider(transport, anthropic, timeout))
        if (openai)
          providers.push(new OpenAiProvider(transport, openai, timeout))
        return new AiProviderRegistry(providers)
      },
    },
  ],
  exports: [AiProviderRegistry],
})
export class AiProvidersModule {}
