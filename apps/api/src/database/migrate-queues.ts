import { runMigrations } from "bullmq"
import type { Client, PoolClient } from "pg"

import { queueConfig } from "../queue/queue.config.js"

import { databaseConfig } from "./database.config.js"

const ROLE = /^[a-z_][a-z0-9_]*$/

/** Queue DDL uses the owner connection, like application migrations. */
export async function migrateQueues(
  client: PoolClient | Client
): Promise<void> {
  const role = databaseConfig.runtimeRole
  if (!ROLE.test(role))
    throw new Error("databaseConfig.runtimeRole is not a role name")
  await runMigrations(client, queueConfig.schema)
  await client.query(`
    -- BullMQ allocates one hashed sequence per queue on first use. Limit
    -- owner privileges to that fixed allocator rather than granting CREATE.
    alter function bullmq.next_job_id(text) security definer;
    alter function bullmq.next_job_id(text) set search_path = bullmq, pg_catalog;
    revoke all on function bullmq.next_job_id(text) from public;
    grant usage on schema bullmq to ${role};
    grant select, insert, update, delete on all tables in schema bullmq to ${role};
    grant usage, select on all sequences in schema bullmq to ${role};
    grant execute on all functions in schema bullmq to ${role};
  `)
}
