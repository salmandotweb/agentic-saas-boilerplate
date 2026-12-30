import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from "@nestjs/common"
import { Reflector } from "@nestjs/core"
import type { Request } from "express"
import { firstValueFrom, from, type Observable } from "rxjs"

import { apiConfig } from "../api.config.js"
import {
  ROUTE_CLASS_KEY,
  type RouteClassName,
} from "../route-class.decorator.js"

import { TenantScopes } from "./tenant-scopes.js"
import { TENANT_STREAM_KEY } from "./tenant-stream.decorator.js"
import { getWorkspaceContext } from "./tenant.storage.js"
import { REQUIRE_AFTER_COMMIT_KEY } from "./require-after-commit.decorator.js"

/**
 * Runs a scoped handler inside one tenant scope (`TenantScopes.run`): one
 * transaction with the Workspace set on the connection and the statement
 * timeout of the route's `@RouteClass()`, `tenantDb()` for every repository
 * the handler reaches, and `afterTenantCommit` callbacks run only once it
 * has committed.
 *
 * One transaction per request is what keeps a change and its record
 * together: a write and the audit event recording it either both land or
 * neither does (ADR-009); and a throw anywhere in the handler — a refusal, a
 * failed audit write — rolls every write back before the filter renders it.
 *
 * Applied per controller with `@UseInterceptors(TenantTransactionInterceptor)`
 * — `CommonModule` exports it rather than registering it as a global
 * `APP_INTERCEPTOR`, because it holds a pooled connection for the whole
 * handler. A handler inside it reads `tenantDb()` and never the root
 * `Database`: two connections per request exhausts a pool of ten at ten
 * concurrent requests. Every controller carries it, and `TenantRouteCheck`
 * fails the boot on a route that does not.
 *
 * A route the guard scoped no Workspace for — a public route, `/auth/*`,
 * `GET` and `POST /workspaces`, the invitation token routes, health — runs
 * untouched: those are the root-pool exceptions of architecture 02 §
 * Invariants, or open their own scope.
 */
@Injectable()
export class TenantTransactionInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly scopes: TenantScopes
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== "http") return next.handle()
    const request = context.switchToHttp().getRequest<Request>()
    const workspaceContext = getWorkspaceContext(request)
    if (!workspaceContext) return next.handle()
    if (this.reflector.get<boolean>(TENANT_STREAM_KEY, context.getHandler())) {
      // GET-only stream handlers reauthorize each batch inside their own short scope.
      // The boot-time route check rejects this metadata on mutations.
      return next.handle()
    }

    const routeClass =
      this.reflector.getAllAndOverride<RouteClassName>(ROUTE_CLASS_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? "detail"

    return from(
      this.scopes.run(
        {
          workspaceId: workspaceContext.workspaceId,
          projectId: workspaceContext.projectId,
          statementTimeoutMs: apiConfig.statementTimeouts[routeClass],
          context: workspaceContext,
          throwOnAfterCommitError:
            this.reflector.get<boolean>(
              REQUIRE_AFTER_COMMIT_KEY,
              context.getHandler()
            ) === true,
        },
        // A handler may return a value, a promise or an observable; Nest has
        // already normalised all three to an observable here.
        () => firstValueFrom(next.handle(), { defaultValue: undefined })
      )
    )
  }
}
