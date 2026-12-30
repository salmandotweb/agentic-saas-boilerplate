import { BullModule } from "@nestjs/bullmq"
import { Global, Module } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { DiscoveryModule } from "@nestjs/core"
import {
  type ConnectionOptions,
  createPostgresBackend,
  type PostgresPoolConfig,
  setDefaultBackendFactory,
} from "bullmq"

import type { Env } from "../config/env.js"
import { DATABASE_READY } from "../database/inject-database.decorator.js"

import { QueueErrorReporter } from "./queue-errors.js"
import { queueConfig } from "./queue.config.js"
import { QUEUE_NAMES } from "./queue.constants.js"

// Every Queue and Worker created in this process — including the ones
// @nestjs/bullmq builds from decorators — stores its data in PostgreSQL.
// Called at module load, before Nest instantiates anything.
setDefaultBackendFactory(createPostgresBackend)

/**
 * Registers BullMQ against the app database and exposes every queue in
 * `QUEUES` for injection (`@InjectQueue(QUEUES.MAIL)`) anywhere.
 *
 * Processors are NOT registered here. A processor belongs to a
 * `*-worker.module.ts`, and those are imported by `worker.module.ts` alone —
 * that is the whole reason `dist/main.js` can produce jobs it will never
 * consume.
 *
 * The connection settings wait on `DATABASE_READY`, and every Queue on them,
 * so no Queue is built before PostgreSQL has answered. BullMQ's PostgreSQL
 * connection keeps its first failed connection for good: a Queue built while
 * the database was still restarting would refuse every job after it came
 * back, in a process that otherwise looked healthy.
 */
@Global()
@Module({
  imports: [
    DiscoveryModule,
    BullModule.forRootAsync({
      // `DATABASE_READY` is injected for its timing alone.
      inject: [ConfigService, DATABASE_READY],
      useFactory: (config: ConfigService<Env, true>) => {
        const connection: PostgresPoolConfig = {
          connectionString: config.get("DATABASE_URL", { infer: true }),
          schema: queueConfig.schema,
          max: queueConfig.poolSize,
          // The owner migration command provisions this schema. Runtime
          // credentials have data privileges only and never perform DDL.
          migrate: false,
        }
        return {
          connection: connection as ConnectionOptions,
          defaultJobOptions: queueConfig.defaultJobOptions,
        }
      },
    }),
    BullModule.registerQueue(...QUEUE_NAMES.map((name) => ({ name }))),
  ],
  providers: [QueueErrorReporter],
  exports: [BullModule],
})
export class QueueModule {}
