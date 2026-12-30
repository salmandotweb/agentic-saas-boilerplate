import { Logger, type Provider } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { drizzle } from "drizzle-orm/node-postgres"
import { Pool } from "pg"

import type { Env } from "../config/env.js"

import { awaitRuntimeRole } from "./assert-runtime-role.js"
import { databaseConfig } from "./database.config.js"
import type { Database } from "./database.types.js"
import {
  DATABASE,
  DATABASE_READY,
  PG_POOL,
} from "./inject-database.decorator.js"
import { reportConnectionErrors } from "./pool-errors.js"
import * as schema from "./schema/index.js"

const logger = new Logger("Database")

/**
 * The pool and the Drizzle handle built on it. Kept apart from
 * `database.module.ts` so a test can reuse the same factories with a
 * different `ConfigService`.
 *
 * The pool is handed to nothing until PostgreSQL has answered and the login
 * is the runtime role (`awaitRuntimeRole`): the check runs in the factory,
 * so every provider that takes the pool, the Drizzle handle or
 * `DATABASE_READY` is built after it. That order matters beyond the role.
 * BullMQ's PostgreSQL connection remembers its first failed connection for
 * good, so a queue built while the database is still away would stay broken
 * after it returned; the queues wait on `DATABASE_READY` (`queue.module.ts`).
 *
 * Every process that builds the application therefore needs PostgreSQL, bar
 * one: the OpenAPI generator replaces this provider with a pool that refuses
 * every statement (`without-database.ts`).
 *
 * `casing: "snake_case"` is set here and in `drizzle.config.ts`, and nowhere
 * else: schema files write camelCase properties with no explicit column
 * names, and both the runtime and drizzle-kit derive the same column names
 * from them. Changing it in one place only would silently produce migrations
 * that do not match the queries.
 */
export const databaseProviders: Provider[] = [
  {
    provide: PG_POOL,
    inject: [ConfigService],
    useFactory: async (config: ConfigService<Env, true>) => {
      const pool = new Pool({
        connectionString: config.get("DATABASE_URL", { infer: true }),
        max: databaseConfig.poolSize,
        connectionTimeoutMillis: databaseConfig.connectionTimeoutMs,
        idleTimeoutMillis: databaseConfig.idleTimeoutMs,
      })
      reportConnectionErrors(pool, logger)
      try {
        await awaitRuntimeRole(pool, logger)
      } catch (error) {
        await pool.end()
        throw error
      }
      return pool
    },
  },
  {
    provide: DATABASE,
    inject: [PG_POOL],
    useFactory: (pool: Pool): Database =>
      drizzle({ client: pool, schema, casing: "snake_case" }),
  },
  {
    provide: DATABASE_READY,
    inject: [PG_POOL],
    useFactory: () => true,
  },
]
