import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  RequestMethod,
} from "@nestjs/common"
import {
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from "@nestjs/common/constants"
import { DiscoveryService, MetadataScanner, Reflector } from "@nestjs/core"

import { SCOPING_PARAMS } from "../auth/access.guard.js"
import { AUTH_MODE_KEY, type AuthMode } from "../auth/auth.decorator.js"
import { IdempotencyInterceptor } from "../idempotency/idempotency.interceptor.js"
import { ROUTE_CLASS_KEY } from "../route-class.decorator.js"

import { TenantTransactionInterceptor } from "./tenant-transaction.interceptor.js"
import { TENANT_STREAM_KEY } from "./tenant-stream.decorator.js"

/** A route as the check sees it. */
export interface RouteShape {
  /** `Controller.method`, for the boot error. */
  name: string
  hasRouteClass: boolean
  intercepted: boolean
  stream?: { get: boolean; scoped: boolean } | undefined
  /**
   * Set on an `@Idempotent()` route: whether it is a `POST`; whether the
   * guard always scopes it to a Workspace (`scopesWorkspace`), without which
   * `TenantTransactionInterceptor` opens no transaction and the key has no
   * Workspace to belong to; and whether its `IdempotencyInterceptor` runs
   * inside that interceptor, whose transaction it stores its answer in.
   */
  idempotent?:
    { post: boolean; scoped: boolean; insideTenant: boolean } | undefined
}

/**
 * Whether `AccessGuard` scopes every request to a route to a Workspace: it
 * takes the session alone, never `public` — an anonymous caller is scoped to
 * nothing — and each of its paths names `:workspaceId` or one of the item ids
 * the guard resolves (`SCOPING_PARAMS`). `modes` is the route's `@Auth()`,
 * the method's over the controller's, as the guard reads it.
 */
export function scopesWorkspace(
  modes: readonly AuthMode[] | undefined,
  paths: readonly string[]
): boolean {
  if (!modes?.includes("session") || modes.includes("public")) return false
  const scoping = new Set(["workspaceId", ...Object.keys(SCOPING_PARAMS)])
  return (
    paths.length > 0 &&
    paths.every((path) =>
      [...path.matchAll(/:([A-Za-z_$][\w$]*)/g)].some(([, name]) =>
        scoping.has(name!)
      )
    )
  )
}

/**
 * What is wrong with `route`, or nothing: every route runs under
 * `TenantTransactionInterceptor` — which opens the request's tenant
 * transaction wherever the guard scoped a Workspace and passes the rest
 * through, so a scoped route can never reach a repository with no scope to
 * read (architecture 02 § Invariants) — and declares its `@RouteClass()`,
 * the statement timeout of that transaction (architecture 04). An
 * `@Idempotent()` route is a `POST` the guard always scopes to a Workspace,
 * whose `IdempotencyInterceptor` runs inside that transaction, so its stored
 * answer is the Workspace's and commits or rolls back with the change it
 * answers (architecture 04 § Idempotency).
 */
export function routeFaults(route: RouteShape): string[] {
  const faults: string[] = []
  if (!route.intercepted) {
    faults.push(`${route.name} runs outside TenantTransactionInterceptor`)
  }
  if (!route.hasRouteClass) faults.push(`${route.name} has no @RouteClass()`)
  if (route.stream && (!route.stream.get || !route.stream.scoped)) {
    faults.push(`${route.name} uses @TenantStream outside a session-scoped GET`)
  }
  if (route.idempotent && !route.idempotent.post) {
    faults.push(`${route.name} is @Idempotent() but not a POST`)
  }
  if (route.idempotent && !route.idempotent.scoped) {
    faults.push(
      `${route.name} is @Idempotent() but not scoped to a Workspace (a session-only route whose path names :workspaceId or an item id)`
    )
  }
  if (route.idempotent && !route.idempotent.insideTenant) {
    faults.push(
      `${route.name} runs IdempotencyInterceptor outside TenantTransactionInterceptor`
    )
  }
  return faults
}

/**
 * Fails the boot on a route `routeFaults` refuses, as `RouteAuthCheck` does
 * on a missing `@Auth()`: a route outside the interceptor would reach its
 * repositories with no transaction to read the day its path gains a scoping
 * id, and a route with no class would run at the `detail` default whatever
 * it costs.
 */
@Injectable()
export class TenantRouteCheck implements OnApplicationBootstrap {
  private readonly logger = new Logger(TenantRouteCheck.name)

  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly reflector: Reflector
  ) {}

  onApplicationBootstrap(): void {
    const faults = this.routes().flatMap(routeFaults)
    if (faults.length > 0) {
      this.logger.error({ faults }, "routes outside the tenant contract")
      throw new Error(`Tenant route contract: ${faults.join("; ")}`)
    }
  }

  private routes(): RouteShape[] {
    const routes: RouteShape[] = []
    for (const wrapper of this.discovery.getControllers()) {
      const instance = wrapper.instance as Record<string, unknown> | undefined
      const controller = wrapper.metatype
      if (!instance || !controller) continue
      const classChain = this.interceptors(controller)
      const onClass = classChain.includes(TenantTransactionInterceptor)
      const classHasRouteClass =
        this.reflector.get(ROUTE_CLASS_KEY, controller) !== undefined
      const classPaths = this.paths(controller)
      const classModes = this.reflector.get<AuthMode[] | undefined>(
        AUTH_MODE_KEY,
        controller
      )

      for (const method of this.scanner.getAllMethodNames(
        Object.getPrototypeOf(instance)
      )) {
        const handler = instance[method]
        if (typeof handler !== "function") continue
        // Only real handlers carry Nest's path metadata (see RouteAuthCheck).
        const own = this.reflector.get<string | string[] | undefined>(
          PATH_METADATA,
          handler
        )
        if (own === undefined) continue
        // Nest runs the class's interceptors first, each list in order.
        const chain = [...classChain, ...this.interceptors(handler)]
        const tenantAt = chain.indexOf(TenantTransactionInterceptor)
        const idempotentAt = chain.indexOf(IdempotencyInterceptor)
        routes.push({
          name: `${controller.name}.${method}`,
          hasRouteClass:
            classHasRouteClass ||
            this.reflector.get(ROUTE_CLASS_KEY, handler) !== undefined,
          intercepted: onClass || tenantAt >= 0,
          stream: this.reflector.get<boolean>(TENANT_STREAM_KEY, handler)
            ? {
                get:
                  this.reflector.get<RequestMethod>(
                    METHOD_METADATA,
                    handler
                  ) === RequestMethod.GET,
                scoped: scopesWorkspace(
                  this.reflector.get<AuthMode[]>(AUTH_MODE_KEY, handler) ??
                    classModes,
                  classPaths.flatMap((prefix) =>
                    this.paths(handler).map((path) => `${prefix}/${path}`)
                  )
                ),
              }
            : undefined,
          idempotent:
            idempotentAt < 0
              ? undefined
              : {
                  post:
                    this.reflector.get<RequestMethod | undefined>(
                      METHOD_METADATA,
                      handler
                    ) === RequestMethod.POST,
                  scoped: scopesWorkspace(
                    this.reflector.get<AuthMode[] | undefined>(
                      AUTH_MODE_KEY,
                      handler
                    ) ?? classModes,
                    classPaths.flatMap((prefix) =>
                      this.paths(handler).map((path) => `${prefix}/${path}`)
                    )
                  ),
                  insideTenant: tenantAt >= 0 && tenantAt < idempotentAt,
                },
        })
      }
    }
    return routes
  }

  /** A controller's or a handler's paths; Nest takes a string or a list. */
  private paths(target: object): string[] {
    const paths = this.reflector.get<string | string[] | undefined>(
      PATH_METADATA,
      target as never
    )
    if (paths === undefined) return [""]
    return Array.isArray(paths) ? paths : [paths]
  }

  private interceptors(target: object): unknown[] {
    return (
      this.reflector.get<unknown[] | undefined>(
        INTERCEPTORS_METADATA,
        target as never
      ) ?? []
    )
  }
}
