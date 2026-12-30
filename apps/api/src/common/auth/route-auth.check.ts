import { Injectable, Logger, type OnApplicationBootstrap } from "@nestjs/common"
import { PATH_METADATA } from "@nestjs/common/constants"
import { DiscoveryService, MetadataScanner, Reflector } from "@nestjs/core"

import { AUTH_MODE_KEY, type AuthMode } from "./auth.decorator.js"

/**
 * Fails the boot when a handler carries no `@Auth(...)`.
 *
 * Without this, forgetting the decorator is an endpoint that quietly accepts
 * anybody — the worst kind of defect, because nothing fails until someone
 * finds it. With it, the mistake is a startup error naming the method.
 */
@Injectable()
export class RouteAuthCheck implements OnApplicationBootstrap {
  private readonly logger = new Logger(RouteAuthCheck.name)

  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly reflector: Reflector
  ) {}

  onApplicationBootstrap(): void {
    const missing: string[] = []

    for (const wrapper of this.discovery.getControllers()) {
      const instance = wrapper.instance
      if (!instance) continue
      const controller = wrapper.metatype
      if (!controller) continue
      const onClass = this.reflector.get<AuthMode[]>(AUTH_MODE_KEY, controller)

      for (const method of this.scanner.getAllMethodNames(
        Object.getPrototypeOf(instance)
      )) {
        const handler = (instance as Record<string, unknown>)[method]
        if (typeof handler !== "function") continue
        // Only real route handlers. TypeScript's `private` is erased at
        // runtime, so a controller's helper methods sit on the prototype
        // looking exactly like routes; Nest's own path metadata is what
        // actually distinguishes them. Compare against undefined, because a
        // handler mapped at the controller root has an empty path.
        const routePath = this.reflector.get<string | undefined>(
          PATH_METADATA,
          handler
        )
        if (routePath === undefined) continue
        const onMethod = this.reflector.get<AuthMode[]>(AUTH_MODE_KEY, handler)
        if (!onMethod?.length && !onClass?.length) {
          missing.push(`${controller.name}.${method}`)
        }
      }
    }

    if (missing.length > 0) {
      this.logger.error({ handlers: missing }, "handlers without @Auth()")
      throw new Error(
        `Every route handler must declare @Auth(...). Missing on: ${missing.join(", ")}`
      )
    }
  }
}
