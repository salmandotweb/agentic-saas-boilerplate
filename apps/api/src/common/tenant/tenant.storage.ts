import { AsyncLocalStorage } from "node:async_hooks"

import type { Request } from "express"

import type { TenantDb } from "../../database/database.types.js"

import type { WorkspaceContext } from "./workspace-context.js"

/**
 * What a tenant scope runs inside: the Workspace, its transaction and what
 * waits for the commit. `TenantScopes.run` opens one — for an HTTP request
 * through `TenantTransactionInterceptor`, for a job in its processor, and for
 * the few service paths that act on a Workspace their route does not name
 * (architecture 02 § Reaching the database).
 */
export interface TenantScope {
  /** Database uuid of the Workspace every statement in the scope is for. */
  workspaceId: string
  /** The request's context; absent in a scope a job or a service opened. */
  context?: WorkspaceContext | undefined
  /** The scope's one transaction, with `app.workspace_id` set on it. */
  db: TenantDb
  /**
   * Run once `db` has committed. Absent in a scope entered on a transaction
   * someone else commits (`TenantScopes.within`), where nothing would drain
   * it, so `afterTenantCommit` refuses there.
   */
  afterCommit?: Array<() => Promise<void>> | undefined
}

const storage = new AsyncLocalStorage<TenantScope>()

/**
 * The holder for the current scope. `TenantScopes` is the only code that
 * enters one; everything else reads it through the functions below.
 */
export const TenantStorage = {
  run<T>(scope: TenantScope, fn: () => T): T {
    return storage.run(scope, fn)
  },
  current(): TenantScope | undefined {
    return storage.getStore()
  },
}

/** Thrown when code expecting a tenant scope ran outside one. */
export class WorkspaceContextMissing extends Error {
  constructor() {
    super(
      "No tenant scope: the route has no :workspaceId or item id parameter and nothing opened one with TenantScopes, or the guard did not run"
    )
    this.name = "WorkspaceContextMissing"
  }
}

/** The current request's workspace context, or throws. */
export function workspace(): WorkspaceContext {
  const context = storage.getStore()?.context
  if (!context) throw new WorkspaceContextMissing()
  return context
}

/**
 * The current scope's transaction, or throws. Every repository reads its
 * handle here (architecture 03 § Repositories), so a query outside a scope
 * fails loudly instead of quietly taking a second pooled connection.
 */
export function tenantDb(): TenantDb {
  const scope = storage.getStore()
  if (!scope) throw new WorkspaceContextMissing()
  return scope.db
}

/**
 * The current transaction, or `undefined` outside one.
 *
 * Code that may run either inside a scope or outside every scope uses this to
 * stay on the connection it already holds: taking a second one from the pool
 * while the first is open is how a pool of ten deadlocks under ten concurrent
 * requests.
 */
export function tenantDbIfAny(): TenantDb | undefined {
  return storage.getStore()?.db
}

/**
 * Queue durable work only once the scope's transaction has committed. A job
 * enqueued inside the transaction can be picked up by a worker before the row
 * it describes exists, and one enqueued by a transaction that then rolls back
 * describes a row that never will. The only place `queue.add` may appear
 * (`eslint.config.js`, architecture 06 § Invariants).
 */
export function afterTenantCommit(callback: () => Promise<void>): void {
  const scope = storage.getStore()
  if (!scope?.afterCommit) throw new WorkspaceContextMissing()
  scope.afterCommit.push(callback)
}

const WORKSPACE_KEY = Symbol("workspace")

type RequestWithWorkspace = Request & { [WORKSPACE_KEY]?: WorkspaceContext }

/** The guard attaches the context to the request; the interceptor picks it up. */
export function setWorkspaceContext(
  request: Request,
  context: WorkspaceContext
): void {
  ;(request as RequestWithWorkspace)[WORKSPACE_KEY] = context
}

export function getWorkspaceContext(
  request: Request
): WorkspaceContext | undefined {
  return (request as RequestWithWorkspace)[WORKSPACE_KEY]
}
