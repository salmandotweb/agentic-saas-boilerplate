import {
  Controller,
  Get,
  type INestApplicationContext,
  Module,
  Patch,
  Post,
  UseInterceptors,
} from "@nestjs/common"
import { DiscoveryModule } from "@nestjs/core"
import { Test } from "@nestjs/testing"

import { Auth } from "../auth/auth.decorator.js"
import { IdempotencyInterceptor } from "../idempotency/idempotency.interceptor.js"
import { Idempotent } from "../idempotency/idempotent.decorator.js"
import { RouteClass } from "../route-class.decorator.js"
import {
  routeFaults,
  scopesWorkspace,
  TenantRouteCheck,
} from "./tenant-route.check.js"
import { TenantTransactionInterceptor } from "./tenant-transaction.interceptor.js"

describe("routeFaults", () => {
  const route = { name: "C.m", hasRouteClass: true, intercepted: true }

  it("passes a route under the interceptor with a class", () => {
    expect(routeFaults(route)).toEqual([])
  })

  it("permits explicit short-scope streams only on session-scoped GETs", () => {
    expect(
      routeFaults({ ...route, stream: { get: true, scoped: true } })
    ).toEqual([])
    expect(
      routeFaults({ ...route, stream: { get: false, scoped: true } })
    ).toEqual(["C.m uses @TenantStream outside a session-scoped GET"])
    expect(
      routeFaults({ ...route, stream: { get: true, scoped: false } })
    ).toEqual(["C.m uses @TenantStream outside a session-scoped GET"])
  })

  it("refuses a route with no @RouteClass()", () => {
    expect(routeFaults({ ...route, hasRouteClass: false })).toEqual([
      "C.m has no @RouteClass()",
    ])
  })

  it("refuses a route outside the interceptor, and names both faults", () => {
    expect(routeFaults({ ...route, intercepted: false })).toEqual([
      "C.m runs outside TenantTransactionInterceptor",
    ])
    expect(
      routeFaults({ name: "C.m", hasRouteClass: false, intercepted: false })
    ).toEqual([
      "C.m runs outside TenantTransactionInterceptor",
      "C.m has no @RouteClass()",
    ])
  })

  const keyed = { post: true, scoped: true, insideTenant: true }

  it("passes a scoped @Idempotent() POST whose interceptor runs inside the transaction", () => {
    expect(routeFaults({ ...route, idempotent: keyed })).toEqual([])
  })

  it("refuses an @Idempotent() route that is not a POST, is not scoped, or runs outside the transaction", () => {
    expect(
      routeFaults({ ...route, idempotent: { ...keyed, post: false } })
    ).toEqual(["C.m is @Idempotent() but not a POST"])
    expect(
      routeFaults({ ...route, idempotent: { ...keyed, scoped: false } })
    ).toEqual([
      "C.m is @Idempotent() but not scoped to a Workspace (a session-only route whose path names :workspaceId or an item id)",
    ])
    expect(
      routeFaults({ ...route, idempotent: { ...keyed, insideTenant: false } })
    ).toEqual([
      "C.m runs IdempotencyInterceptor outside TenantTransactionInterceptor",
    ])
  })
})

describe("scopesWorkspace", () => {
  it("is true for a session route whose path names the Workspace or an item id", () => {
    expect(
      scopesWorkspace(["session"], ["/workspaces/:workspaceId/members"])
    ).toBe(true)
    expect(scopesWorkspace(["session"], ["projects/:projectId"])).toBe(true)
  })

  it("is false for a path the guard scopes nothing for", () => {
    expect(scopesWorkspace(["session"], ["/workspaces"])).toBe(false)
    expect(scopesWorkspace(["session"], ["invitations/:token/accept"])).toBe(
      false
    )
    // An id the guard does not resolve to a Workspace scopes nothing.
    expect(scopesWorkspace(["session"], ["auth/sessions/:sessionId"])).toBe(
      false
    )
    expect(scopesWorkspace(["session"], [])).toBe(false)
  })

  it("is false when any of the route's paths is unscoped", () => {
    expect(
      scopesWorkspace(["session"], ["projects/:projectId", "projects"])
    ).toBe(false)
  })

  it("is false for a route an anonymous caller may reach, or with no @Auth()", () => {
    expect(
      scopesWorkspace(
        ["public", "session"],
        ["workspaces/:workspaceId/members"]
      )
    ).toBe(false)
    expect(
      scopesWorkspace(["public"], ["workspaces/:workspaceId/members"])
    ).toBe(false)
    expect(
      scopesWorkspace(undefined, ["workspaces/:workspaceId/members"])
    ).toBe(false)
  })
})

describe("TenantRouteCheck", () => {
  async function boot(
    controller: new () => object
  ): Promise<INestApplicationContext> {
    @Module({
      imports: [DiscoveryModule],
      controllers: [controller],
      providers: [TenantRouteCheck],
    })
    class Probe {}
    const fixture = await Test.createTestingModule({ imports: [Probe] })
      .overrideInterceptor(TenantTransactionInterceptor)
      .useValue({ intercept: () => undefined })
      .overrideInterceptor(IdempotencyInterceptor)
      .useValue({ intercept: () => undefined })
      .compile()
    return fixture.createNestApplication({ logger: false }).init()
  }

  it("boots a controller that keeps the contract", async () => {
    @UseInterceptors(TenantTransactionInterceptor)
    @Controller("projects")
    class Kept {
      @Get(":projectId")
      @RouteClass("detail")
      get() {}
    }
    const app = await boot(Kept)
    await app.close()
  })

  it("boots a controller whose route opts in by itself", async () => {
    @Controller("auth")
    class PerRoute {
      @Get("me")
      @UseInterceptors(TenantTransactionInterceptor)
      @RouteClass("detail")
      me() {}
    }
    const app = await boot(PerRoute)
    await app.close()
  })

  it("fails the boot on a route outside the interceptor", async () => {
    @Controller("projects")
    class Bare {
      @Patch(":projectId")
      @RouteClass("mutation")
      update() {}
    }
    await expect(boot(Bare)).rejects.toThrow(
      "Bare.update runs outside TenantTransactionInterceptor"
    )
  })

  it("fails the boot on a route with no class", async () => {
    @UseInterceptors(TenantTransactionInterceptor)
    @Controller("auth")
    class Classless {
      @Get("me")
      me() {}
    }
    await expect(boot(Classless)).rejects.toThrow(
      "Classless.me has no @RouteClass()"
    )
  })

  it("boots an @Idempotent() POST under the controller's interceptor", async () => {
    @UseInterceptors(TenantTransactionInterceptor)
    @Auth("session")
    @Controller("workspaces")
    class Keyed {
      @Post(":workspaceId/members")
      @RouteClass("mutation")
      @Idempotent()
      invite() {}
    }
    const app = await boot(Keyed)
    await app.close()
  })

  it("fails the boot on an @Idempotent() route that is not a POST", async () => {
    @UseInterceptors(TenantTransactionInterceptor)
    @Auth("session")
    @Controller("workspaces")
    class Read {
      @Get(":workspaceId/members")
      @RouteClass("list")
      @Idempotent()
      list() {}
    }
    await expect(boot(Read)).rejects.toThrow(
      "Read.list is @Idempotent() but not a POST"
    )
  })

  it("fails the boot on an @Idempotent() route the guard scopes to no Workspace", async () => {
    @UseInterceptors(TenantTransactionInterceptor)
    @Controller()
    class Unscoped {
      @Post("workspaces")
      @Auth("session")
      @RouteClass("mutation")
      @Idempotent()
      create() {}

      @Post("workspaces/:workspaceId/members")
      @Auth("public", "session")
      @RouteClass("mutation")
      @Idempotent()
      invite() {}
    }
    const refused = boot(Unscoped)
    await expect(refused).rejects.toThrow(
      "Unscoped.create is @Idempotent() but not scoped to a Workspace"
    )
    await expect(refused).rejects.toThrow(
      "Unscoped.invite is @Idempotent() but not scoped to a Workspace"
    )
  })

  it("fails the boot when the idempotency interceptor would run outside the transaction", async () => {
    @Auth("session")
    @Controller("workspaces")
    class Inverted {
      @Post(":workspaceId/members")
      @RouteClass("mutation")
      @UseInterceptors(IdempotencyInterceptor, TenantTransactionInterceptor)
      invite() {}
    }
    await expect(boot(Inverted)).rejects.toThrow(
      "Inverted.invite runs IdempotencyInterceptor outside TenantTransactionInterceptor"
    )
  })
})
