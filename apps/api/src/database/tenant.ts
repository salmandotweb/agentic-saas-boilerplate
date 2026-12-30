import { sql } from "drizzle-orm"

import { databaseConfig } from "./database.config.js"
import type { Database, TenantDb } from "./database.types.js"

export interface TenantSettings {
  /** Database uuid of the Workspace every statement is scoped to. */
  workspaceId: string
  /** Database uuid of the Project, when the route names one. */
  projectId?: string | undefined
  statementTimeoutMs?: number | undefined
}

/**
 * Runs `fn` inside one transaction that carries the Workspace as PostgreSQL
 * settings (`app.workspace_id`, `app.project_id`) and a statement timeout.
 *
 * The settings are what the row-level security policies read (ADR-005), and
 * repositories scope every statement explicitly as well. Both together is
 * the point — the policy is the floor, the explicit predicate is the index.
 */
export async function withTenant<T>(
  db: Database,
  settings: TenantSettings,
  fn: (tx: TenantDb) => Promise<T>
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`
      select set_config('app.workspace_id', ${settings.workspaceId}, true),
             set_config('app.project_id', ${settings.projectId ?? ""}, true),
             set_config('statement_timeout', ${String(
               settings.statementTimeoutMs ?? databaseConfig.statementTimeoutMs
             )}, true)`)
    return fn(tx)
  })
}

/**
 * Points a transaction that is already open at one Workspace, as `withTenant`
 * does when it opens one: `app.workspace_id` for the rest of the transaction
 * and no `app.project_id`. For the one transaction that writes in several
 * Workspaces in turn — account deletion's, the auth repository's root-pool
 * exception (architecture 02 § Invariants) — before each Workspace's writes.
 * The statement timeout stays the transaction's own.
 */
export async function enterTenant(
  tx: TenantDb,
  workspaceId: string
): Promise<void> {
  // Canonical text form, as a path id may arrive in upper case.
  await tx.execute(sql`
    select set_config('app.workspace_id', ${workspaceId}::uuid::text, true),
           set_config('app.project_id', '', true)`)
}
