import {
  type DynamicModule,
  Global,
  Inject,
  type INestApplicationContext,
  Module,
  type OnApplicationShutdown,
} from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { TerminusModule } from "@nestjs/terminus"

import { TenantScopes } from "../common/tenant/tenant-scopes.js"
import { LoggerModule } from "../telemetry/logger.module.js"

import { DatabaseHealthIndicator } from "./database.health.js"
import { HealthController } from "./health.controller.js"
import { ProviderHealthIndicator } from "./provider.health.js"
import { QueueHealthIndicator } from "./queue.health.js"
import { QueueMetricsHealthIndicator } from "./queue-metrics.health.js"

const WORKER_CONTEXT = Symbol("WORKER_CONTEXT")

/**
 * Worker feature modules import product controllers transitively. Keep them
 * in the headless context; the listening container owns this controller alone
 * and reuses the worker's existing checks, without another database pool.
 */
@Global()
@Module({})
export class WorkerHealthModule implements OnApplicationShutdown {
  constructor(
    @Inject(WORKER_CONTEXT) private readonly worker: INestApplicationContext
  ) {}

  static forWorker(worker: INestApplicationContext): DynamicModule {
    return {
      module: WorkerHealthModule,
      imports: [TerminusModule, LoggerModule],
      controllers: [HealthController],
      providers: [
        { provide: WORKER_CONTEXT, useValue: worker },
        ...[
          ConfigService,
          TenantScopes,
          DatabaseHealthIndicator,
          QueueHealthIndicator,
          ProviderHealthIndicator,
          QueueMetricsHealthIndicator,
        ].map((token) => ({ provide: token, useValue: worker.get(token) })),
      ],
      exports: [ConfigService],
    }
  }

  async onApplicationShutdown(): Promise<void> {
    // The listener owns the whole standalone worker's shutdown. BullMQ can
    // finish its in-flight jobs before the headless context closes its pool.
    await this.worker.close()
  }
}
