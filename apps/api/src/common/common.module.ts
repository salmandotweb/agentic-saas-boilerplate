import { Global, Module } from "@nestjs/common"
import { APP_FILTER, APP_GUARD, DiscoveryModule } from "@nestjs/core"

import { AuthModule } from "../modules/auth/auth.module.js"
import { WorkspacesModule } from "../modules/workspaces/workspaces.module.js"

import { AccessGuard } from "./auth/access.guard.js"
import { RouteAuthCheck } from "./auth/route-auth.check.js"
import { ProblemDetailsFilter } from "./problems/problem-details.filter.js"
import { RateLimitGuard } from "./rate-limit/rate-limit.guard.js"
import { RateLimitModule } from "./rate-limit/rate-limit.module.js"
import { TenantRouteCheck } from "./tenant/tenant-route.check.js"
import { TenantTransactionInterceptor } from "./tenant/tenant-transaction.interceptor.js"

/**
 * The request pipeline every HTTP route runs through:
 *
 * 1. `RateLimitGuard` — PostgreSQL request buckets, before authentication work;
 *    then `AccessGuard` — who is calling, which Workspace, and may they reach the
 *    handler (plus the CSRF rule for cookie writes);
 * 2. `TenantTransactionInterceptor`, on every controller — a scoped handler
 *    in one tenant transaction — and, inside it on an `@Idempotent()` route,
 *    `IdempotencyInterceptor`, which stores the answer to an
 *    `Idempotency-Key` in that transaction and replays it (`IdempotencyModule`,
 *    imported by the module that declares such a route);
 * 3. `ProblemDetailsFilter` — every failure as `application/problem+json`.
 *
 * `RouteAuthCheck` runs once at boot and fails it if any handler lacks
 * `@Auth(...)`; `TenantRouteCheck` if any runs outside the interceptor or
 * lacks `@RouteClass()`.
 *
 * `TenantTransactionInterceptor` is exported rather than registered globally,
 * and is applied per controller with `@UseInterceptors(...)`. It holds a
 * pooled connection for the whole handler, so a handler inside it reads
 * `tenantDb()` and never the root `Database` — two connections per request
 * deadlocks the pool under load. See `AGENTS.md`.
 *
 * Imported by `AppModule` only: the worker has no HTTP routes. `TenantScopes`,
 * which the interceptor opens its scope with, is `TenantModule`'s, in
 * `CoreModule`, because the worker opens scopes too.
 *
 * `AuthModule` and `WorkspacesModule` are imported because Nest resolves a
 * globally-registered guard's dependencies from the module that declares it.
 * Those two must export `AuthService` and `WorkspacesService` respectively —
 * the only thing `common/` knows about the domain.
 */
@Global()
@Module({
  imports: [DiscoveryModule, AuthModule, WorkspacesModule, RateLimitModule],
  providers: [
    { provide: APP_GUARD, useExisting: RateLimitGuard },
    { provide: APP_GUARD, useClass: AccessGuard },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    RouteAuthCheck,
    TenantRouteCheck,
    TenantTransactionInterceptor,
  ],
  exports: [TenantTransactionInterceptor],
})
export class CommonModule {}
