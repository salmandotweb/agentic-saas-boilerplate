import { Module } from "@nestjs/common"

import { CursorModule } from "./common/http/cursor.module.js"
import { TenantModule } from "./common/tenant/tenant.module.js"
import { ConfigModule } from "./config/config.module.js"
import { DatabaseModule } from "./database/database.module.js"
import { QueueModule } from "./queue/queue.module.js"
import { LoggerModule } from "./telemetry/logger.module.js"

/**
 * Infrastructure shared by every entrypoint: the validated environment,
 * structured logging, PostgreSQL, the queues, the cursor codec every list
 * signs its pages with, and `TenantScopes`, which a request and a job alike
 * open their tenant transaction with.
 *
 * Every module in here is `@Global()`, so `AppModule` and `WorkerModule`
 * import `CoreModule` once and nothing else has to.
 */
@Module({
  imports: [
    ConfigModule,
    LoggerModule,
    DatabaseModule,
    QueueModule,
    CursorModule,
    TenantModule,
  ],
})
export class CoreModule {}
