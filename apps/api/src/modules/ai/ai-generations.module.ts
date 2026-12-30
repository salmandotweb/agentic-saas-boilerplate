import { Module } from "@nestjs/common"

import { IdempotencyModule } from "../../common/idempotency/idempotency.module.js"
import { WorkspacesModule } from "../workspaces/workspaces.module.js"
import { AiGenerationsController } from "./ai-generations.controller.js"
import { AiGenerationsRepository } from "./ai-generations.repository.js"
import { AiGenerationsService } from "./ai-generations.service.js"
import { ProviderAvailabilityModule } from "./provider-availability.module.js"

/**
 * AI generations over HTTP (scope 07): list, read and ask, the `ai_generations`
 * rows and the `generate` job's producer. It holds no provider credential and
 * makes no provider call (ADR-010): whether a deployment can run a model is
 * `ProviderAvailability`'s signal, and the call is the worker's
 * (`AiGenerationsWorkerModule`).
 */
@Module({
  imports: [WorkspacesModule, IdempotencyModule, ProviderAvailabilityModule],
  controllers: [AiGenerationsController],
  providers: [AiGenerationsRepository, AiGenerationsService],
})
export class AiGenerationsModule {}
