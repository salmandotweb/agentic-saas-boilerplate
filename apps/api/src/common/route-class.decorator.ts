import { SetMetadata } from "@nestjs/common"

import { apiConfig } from "./api.config.js"

/**
 * The route's cost profile, declared on every route (`TenantRouteCheck`
 * fails the boot without it). On a route the guard scopes it picks the
 * `statement_timeout` of the request's tenant transaction from
 * `apiConfig.statementTimeouts`, so a Workspace's deletion cannot be held to
 * a detail read's budget by accident, nor a read given a deletion's; the
 * interceptor falls back to `detail`. A route that opens its own scope — sign-up, `POST /workspaces`,
 * an invitation's accept — runs it at `mutation` and says so. Every other
 * route the interceptor passes through — the rest of `/auth/*`,
 * `GET /workspaces`, `GET /invitations/:token`, health — opens no tenant
 * transaction and reads the root pool, which has no timeout of its own:
 * there the class, `public` included, is recorded for when the route opens
 * one, and sets nothing.
 */
export type RouteClassName = keyof typeof apiConfig.statementTimeouts

export const ROUTE_CLASS_KEY = "acme:route-class"

export const RouteClass = (name: RouteClassName) =>
  SetMetadata(ROUTE_CLASS_KEY, name)
