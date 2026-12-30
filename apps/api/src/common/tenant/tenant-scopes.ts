import { Injectable, Logger } from "@nestjs/common"

import type { Database, TenantDb } from "../../database/database.types.js"
import { InjectDatabase } from "../../database/inject-database.decorator.js"
import {
  enterTenant,
  type TenantSettings,
  withTenant,
} from "../../database/tenant.js"

import { TenantStorage } from "./tenant.storage.js"
import type { WorkspaceContext } from "./workspace-context.js"

export interface TenantScopeSettings extends TenantSettings {
  /** The request's context, when a request opens the scope. */
  context?: WorkspaceContext | undefined
  /** Worker retries repair a failed follow-up enqueue from committed state. */
  throwOnAfterCommitError?: boolean | undefined
}

/**
 * The one way into a tenant scope (architecture 02 § Reaching the
 * database): a `withTenant` transaction with `TenantStorage` around the work,
 * so every repository inside reads it through `tenantDb()`, and the
 * `afterTenantCommit` callbacks run once it has committed — never when it
 * rolls back.
 *
 * `TenantTransactionInterceptor` opens one per scoped request. Outside a
 * request's own scope it is opened by the code that knows the Workspace:
 * each job's processor from the `workspaceId` in its payload, sign-up and
 * `POST /workspaces` for the Workspace they mint (`inNewWorkspace`), and an
 * invitation's accept for the invitation's Workspace, which its route cannot
 * name. It is the only holder of the root `Database` a service reaches.
 */
@Injectable()
export class TenantScopes {
  private readonly logger = new Logger(TenantScopes.name)

  constructor(@InjectDatabase() private readonly db: Database) {}

  /**
   * Runs `fn` in a new scope on its own transaction and returns its result
   * once the transaction has committed and every `afterTenantCommit`
   * callback has run. A callback that fails is logged. Requests keep their
   * committed result; workers may opt into throwing after all callbacks
   * drain, so redelivery repairs the missing follow-up from committed state.
   *
   * Refuses to open inside another scope: a second transaction would take a
   * second pooled connection while the first is held, which is how a pool of
   * ten deadlocks under ten concurrent requests.
   */
  async run<T>(
    settings: TenantScopeSettings,
    fn: () => Promise<T>
  ): Promise<T> {
    if (TenantStorage.current()) {
      throw new Error(
        "A tenant scope is already open here; a second would hold a second connection"
      )
    }
    const afterCommit: Array<() => Promise<void>> = []
    const result = await withTenant(this.db, settings, (tx) =>
      TenantStorage.run(
        {
          workspaceId: settings.workspaceId,
          context: settings.context,
          db: tx,
          afterCommit,
        },
        fn
      )
    )
    // Only now is the data a job describes visible to the worker.
    const failures: Error[] = []
    for (const callback of afterCommit) {
      await callback().catch((error: unknown) => {
        const failure =
          error instanceof Error ? error : new Error(String(error))
        failures.push(failure)
        this.logger.error(
          {
            // Only a request's: a job's scope has none, and an explicit
            // `undefined` would wipe the job's own id, which `runJob` puts on
            // every line it writes.
            ...(settings.context
              ? { request_id: settings.context.requestId }
              : {}),
            workspace_id: settings.workspaceId,
            err: failure,
          },
          "after-commit callback failed"
        )
      })
    }
    if (settings.throwOnAfterCommitError && failures.length) throw failures[0]
    return result
  }

  /**
   * Runs `fn` in a scope for `workspaceId` on `tx`, a transaction the caller
   * already holds and commits: `app.workspace_id` is pointed at the
   * Workspace first. For account deletion's one root-pool transaction, which
   * writes in each of the User's Workspaces in turn (architecture 02 §
   * Invariants). Nothing drains a callback here, so `afterTenantCommit`
   * refuses inside it.
   */
  async within<T>(
    tx: TenantDb,
    workspaceId: string,
    fn: () => Promise<T>
  ): Promise<T> {
    await enterTenant(tx, workspaceId)
    return TenantStorage.run({ workspaceId, db: tx }, fn)
  }
}
