import { type DynamicModule, Module } from "@nestjs/common"
import { TerminusModule } from "@nestjs/terminus"

import { ProviderAvailabilityModule } from "../modules/ai/provider-availability.module.js"

import { DatabaseHealthIndicator } from "./database.health.js"
import { HealthController } from "./health.controller.js"
import { ProviderHealthIndicator } from "./provider.health.js"
import { QueueHealthIndicator } from "./queue.health.js"
import { QueueMetricsHealthIndicator } from "./queue-metrics.health.js"

/**
 * `GET /api/v1/health`. The first feature module, and the one that proves the
 * wiring: if it answers `ok`, the env validated, the pool connected and the
 * BullMQ schema migrated.
 */
@Module({
  imports: [TerminusModule],
  controllers: [HealthController],
  providers: [DatabaseHealthIndicator, QueueHealthIndicator],
})
export class HealthModule {
  /**
   * The worker's health also reports how the queues it drains are doing and
   * which model providers it holds keys for — only the worker owns
   * credentials, so only its health reads their presence.
   */
  static forWorker(): DynamicModule {
    return {
      module: HealthModule,
      imports: [ProviderAvailabilityModule],
      providers: [ProviderHealthIndicator, QueueMetricsHealthIndicator],
    }
  }
}
