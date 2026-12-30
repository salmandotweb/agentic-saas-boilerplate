import {
  Controller,
  Get,
  Header,
  Optional,
  UseFilters,
  UseInterceptors,
} from "@nestjs/common"
import { ApiOperation, ApiTags } from "@nestjs/swagger"
import {
  HealthCheck,
  type HealthCheckResult,
  HealthCheckService,
} from "@nestjs/terminus"

import { Auth } from "../common/auth/auth.decorator.js"
import { RouteClass } from "../common/route-class.decorator.js"
import { TenantTransactionInterceptor } from "../common/tenant/tenant-transaction.interceptor.js"

import { DatabaseHealthIndicator } from "./database.health.js"
import { HealthExceptionFilter } from "./health.filter.js"
import { ProviderHealthIndicator } from "./provider.health.js"
import { QueueHealthIndicator } from "./queue.health.js"
import { QueueMetricsHealthIndicator } from "./queue-metrics.health.js"

@ApiTags("health")
@Auth("public")
@UseInterceptors(TenantTransactionInterceptor)
@Controller("health")
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly database: DatabaseHealthIndicator,
    private readonly queue: QueueHealthIndicator,
    @Optional() private readonly providers?: ProviderHealthIndicator,
    @Optional() private readonly metrics?: QueueMetricsHealthIndicator
  ) {}

  @Get()
  @RouteClass("public")
  @Header("Cache-Control", "no-store")
  @UseFilters(HealthExceptionFilter)
  @HealthCheck()
  @ApiOperation({
    operationId: "health_check",
    summary: "Readiness check (PostgreSQL and the queue backend)",
  })
  check(): Promise<HealthCheckResult> {
    return this.health.check([
      () => this.database.isHealthy(),
      () => this.queue.isHealthy(),
      ...(this.providers ? [() => this.providers!.isHealthy()] : []),
      ...(this.metrics ? [() => this.metrics!.isHealthy()] : []),
    ])
  }
}
