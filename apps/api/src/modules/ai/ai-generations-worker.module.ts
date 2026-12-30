import { Module } from "@nestjs/common"

import { AiGenerationsProcessor } from "./ai-generations.processor.js"
import { AiGenerationsRepository } from "./ai-generations.repository.js"
import { AiProvidersModule } from "./ai-providers.module.js"

/**
 * The `ai` queue's consumer (scope 07): `AiGenerationsProcessor`, the rows it
 * claims and settles, and the provider adapters it calls, whose credentials
 * only the worker holds (ADR-010). Imported by `worker.module.ts` only.
 */
@Module({
  imports: [AiProvidersModule],
  providers: [AiGenerationsProcessor, AiGenerationsRepository],
})
export class AiGenerationsWorkerModule {}
