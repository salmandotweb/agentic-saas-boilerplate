import type { ExecutionContext } from "@nestjs/common"
import type { ConfigService } from "@nestjs/config"
import { Reflector } from "@nestjs/core"
import {
  BROWSER_MARKER_HEADER,
  BROWSER_MARKER_VALUE,
} from "@acme/shared/constants/app"
import { idToUuid, newId, newUuid } from "@acme/shared/types/ids"
import type { CookieOptions, Request, Response } from "express"

import type { Env } from "../../config/env.js"
import { MEMBER_ROLE, type MemberRole } from "../../database/schema/enums.js"
import type { AuthService } from "../../modules/auth/auth.service.js"
import type { ServiceTokensService } from "../../modules/auth/service-tokens.service.js"
import type { ServiceTokenActor } from "./actor.js"
import { TokenScope } from "./token-scope.decorator.js"
import type { ItemScope } from "../../modules/workspaces/workspaces.repository.js"
import type { WorkspacesService } from "../../modules/workspaces/workspaces.service.js"
import { ProblemException } from "../problems/problem.exception.js"
import { getWorkspaceContext } from "../tenant/tenant.storage.js"
import { AccessGuard } from "./access.guard.js"
import { Auth, AUTH_MODE_KEY } from "./auth.decorator.js"
import { Roles } from "./roles.decorator.js"
import { SignedWebhook } from "./signed-webhook.decorator.js"

const WEB_ORIGIN = "http://localhost:3000"
const WORKSPACE_ID = newId("ws")
/** Where the mocked session's sliding window ends. */
const EXPIRES_AT = new Date("2026-10-23T12:00:00.000Z")

// Real decorators on a real class, so the guard reads the metadata exactly
// as it does for a controller.
class Routes {
  @Auth("session")
  @Roles("admin")
  adminFloor() {}

  @Auth("session")
  @Roles("member")
  memberFloor() {}

  @Auth("session")
  noFloor() {}

  @Auth("public")
  publicRoute() {}

  @SignedWebhook()
  providerWebhook() {}

  @Auth("session", "token")
  @TokenScope("projects:write")
  machineWrite() {}

  @Auth("session", "token")
  undeclaredMachineScope() {}
}

describe("AccessGuard — machine identities", () => {
  const actor: ServiceTokenActor = {
    kind: "service_token",
    workspaceId: idToUuid(WORKSPACE_ID, "ws"),
    tokenId: newUuid(),
    scopes: ["projects:write"],
  }
  function tokenGuard(value: ServiceTokenActor | null = actor) {
    return new AccessGuard(
      new Reflector(),
      { get: () => WEB_ORIGIN } as unknown as ConfigService<Env, true>,
      { authenticate: vi.fn() } as unknown as AuthService,
      {
        membershipOf: vi.fn(),
        scopeOf: vi.fn(),
      } as unknown as WorkspacesService,
      {
        authenticate: vi.fn(async () => value),
      } as unknown as ServiceTokensService
    )
  }
  it("uses explicit token scope without cookie CSRF, acts as a member and never attaches a human id", async () => {
    const req = requestTo(
      "POST",
      { Authorization: "Bearer acme_tok_test" },
      { signedIn: false }
    )
    await expect(
      tokenGuard().canActivate(contextFor("machineWrite", req))
    ).resolves.toBe(true)
    expect(getWorkspaceContext(req)?.actor).toEqual(actor)
    expect(getWorkspaceContext(req)?.actor).not.toHaveProperty("userId")
    expect(getWorkspaceContext(req)?.role).toBe("member")
  })
  it("refuses human-only routes even alongside a session cookie", async () => {
    await expect(
      tokenGuard().canActivate(
        contextFor(
          "noFloor",
          requestTo("GET", { Authorization: "Bearer acme_tok_test" })
        )
      )
    ).rejects.toMatchObject({ code: "forbidden" })
  })
  it("refuses unknown credentials, missing scopes and routes without an explicit scope", async () => {
    const req = requestTo(
      "POST",
      { Authorization: "Bearer acme_tok_test" },
      { signedIn: false }
    )
    await expect(
      tokenGuard(null).canActivate(contextFor("machineWrite", req))
    ).rejects.toMatchObject({ code: "unauthenticated" })
    await expect(
      tokenGuard({ ...actor, scopes: ["projects:read"] }).canActivate(
        contextFor("machineWrite", req)
      )
    ).rejects.toMatchObject({ code: "forbidden" })
    await expect(
      tokenGuard().canActivate(contextFor("undeclaredMachineScope", req))
    ).rejects.toMatchObject({ code: "forbidden" })
  })
  it("returns the same not-found for a foreign workspace", async () => {
    const req = requestTo(
      "GET",
      { Authorization: "Bearer acme_tok_test" },
      { signedIn: false, params: { workspaceId: newId("ws") } }
    )
    await expect(
      tokenGuard().canActivate(contextFor("machineWrite", req))
    ).rejects.toMatchObject({ code: "not_found" })
  })
})

type Handler = keyof Routes

function guardFor(
  role: MemberRole | null,
  items: Record<string, ItemScope> = {}
) {
  const auth = {
    authenticate: vi.fn(async () => ({
      user: { id: "user-1" },
      sessionId: "session-1",
      expiresAt: EXPIRES_AT,
    })),
    sessionCookie: (expiresAt: Date): CookieOptions => ({
      httpOnly: true,
      expires: expiresAt,
    }),
  } as unknown as AuthService
  const workspaces = {
    membershipOf: vi.fn(async () => (role ? { role } : null)),
    scopeOf: vi.fn(async (_kind: string, id: string) => items[id] ?? null),
  } as unknown as WorkspacesService
  const config = {
    get: () => `${WEB_ORIGIN}, http://127.0.0.1:3000`,
  } as unknown as ConfigService<Env, true>
  return new AccessGuard(new Reflector(), config, auth, workspaces)
}

function requestTo(
  method: string,
  headers: Record<string, string> = {},
  {
    signedIn = true,
    params = { workspaceId: WORKSPACE_ID },
  }: { signedIn?: boolean; params?: Record<string, string> } = {}
): Request {
  const lower = Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value])
  )
  return {
    method,
    cookies: signedIn ? { acme_session: "secret" } : {},
    params,
    header: (name: string) => lower[name.toLowerCase()],
  } as unknown as Request
}

/** The `Set-Cookie` calls a request's response received, by request. */
const cookiesSet = new WeakMap<Request, ReturnType<typeof vi.fn>>()

function contextFor(handler: Handler, request: Request): ExecutionContext {
  const cookie = cookiesSet.get(request) ?? vi.fn()
  cookiesSet.set(request, cookie)
  const response = { cookie } as unknown as Response
  return {
    getType: () => "http",
    getHandler: () => Routes.prototype[handler],
    getClass: () => Routes,
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ExecutionContext
}

const FROM_THE_WEB_APP = {
  Origin: WEB_ORIGIN,
  [BROWSER_MARKER_HEADER]: BROWSER_MARKER_VALUE,
}

async function statusOf(promise: Promise<boolean>): Promise<number> {
  try {
    await promise
    return 200
  } catch (error) {
    if (error instanceof ProblemException) return error.getStatus()
    throw error
  }
}

describe("AccessGuard — the @Roles() floor", () => {
  it("admits an owner to an admin route and refuses a member", async () => {
    const owner = guardFor("owner").canActivate(
      contextFor("adminFloor", requestTo("GET"))
    )
    await expect(owner).resolves.toBe(true)

    const member = guardFor("member").canActivate(
      contextFor("adminFloor", requestTo("GET"))
    )
    await expect(member).rejects.toMatchObject({ code: "forbidden" })
  })

  it("refuses exactly the roles below the floor, for every floor", async () => {
    const floors: Partial<Record<Handler, MemberRole>> = {
      adminFloor: "admin",
      memberFloor: "member",
      noFloor: "viewer",
    }
    const rank = (role: MemberRole) => [...MEMBER_ROLE].reverse().indexOf(role)
    for (const [handler, floor] of Object.entries(floors) as [
      Handler,
      MemberRole,
    ][]) {
      for (const role of MEMBER_ROLE) {
        const status = await statusOf(
          guardFor(role).canActivate(contextFor(handler, requestTo("GET")))
        )
        expect(status, `${role} on the ${floor} floor`).toBe(
          rank(role) >= rank(floor) ? 200 : 403
        )
      }
    }
  })

  it("answers a non-Member 404 before any role is considered", async () => {
    const outsider = guardFor(null).canActivate(
      contextFor("adminFloor", requestTo("GET"))
    )
    await expect(outsider).rejects.toMatchObject({ code: "not_found" })
  })
})

describe("AccessGuard — the CSRF pair on cookie-authenticated writes", () => {
  it("passes a write from the web app, with an allowed Origin and the marker", async () => {
    const write = guardFor("owner").canActivate(
      contextFor("noFloor", requestTo("POST", FROM_THE_WEB_APP))
    )
    await expect(write).resolves.toBe(true)
  })

  it("refuses a write without an allowed Origin", async () => {
    for (const headers of [
      { [BROWSER_MARKER_HEADER]: BROWSER_MARKER_VALUE },
      { ...FROM_THE_WEB_APP, Origin: "https://evil.example" },
    ]) {
      const write = guardFor("owner").canActivate(
        contextFor("noFloor", requestTo("POST", headers))
      )
      await expect(write).rejects.toMatchObject({ code: "forbidden" })
    }
  })

  it("refuses a write without the browser marker, or with another value", async () => {
    const withoutMarker: Record<string, string>[] = [
      { Origin: WEB_ORIGIN },
      { Origin: WEB_ORIGIN, [BROWSER_MARKER_HEADER]: "XMLHttpRequest" },
    ]
    for (const headers of withoutMarker) {
      const write = guardFor("owner").canActivate(
        contextFor("noFloor", requestTo("DELETE", headers))
      )
      await expect(write).rejects.toMatchObject({ code: "forbidden" })
    }
  })

  it("does not ask a read for either header", async () => {
    const read = guardFor("viewer").canActivate(
      contextFor("noFloor", requestTo("GET"))
    )
    await expect(read).resolves.toBe(true)
  })
})

describe("AccessGuard — the CSRF pair on public writes", () => {
  it("refuses a signed-out write without either header", async () => {
    const forms: Record<string, string>[] = [
      {},
      { Origin: WEB_ORIGIN },
      { [BROWSER_MARKER_HEADER]: BROWSER_MARKER_VALUE },
      { ...FROM_THE_WEB_APP, Origin: "https://evil.example" },
    ]
    for (const headers of forms) {
      const write = guardFor(null).canActivate(
        contextFor(
          "publicRoute",
          requestTo("POST", headers, { signedIn: false })
        )
      )
      await expect(write).rejects.toMatchObject({ code: "forbidden" })
    }
  })

  it("passes a signed-out write from the web app, and a signed-out read", async () => {
    const write = guardFor(null).canActivate(
      contextFor(
        "publicRoute",
        requestTo("POST", FROM_THE_WEB_APP, { signedIn: false })
      )
    )
    await expect(write).resolves.toBe(true)

    const read = guardFor(null).canActivate(
      contextFor("publicRoute", requestTo("GET", {}, { signedIn: false }))
    )
    await expect(read).resolves.toBe(true)
  })

  it("holds a signed-in write to a public route to the same pair", async () => {
    const write = guardFor("owner").canActivate(
      contextFor("publicRoute", requestTo("POST", { Origin: WEB_ORIGIN }))
    )
    await expect(write).rejects.toMatchObject({ code: "forbidden" })
  })
})

describe("AccessGuard — a provider's signed webhook", () => {
  it("asks a server-to-server write for neither half of the pair, and reads no credential", async () => {
    for (const signedIn of [false, true]) {
      const request = requestTo(
        "POST",
        { Authorization: "Bearer acme_tok_not-a-token" },
        { signedIn, params: {} }
      )
      const guard = guardFor("owner")
      await expect(
        guard.canActivate(contextFor("providerWebhook", request))
      ).resolves.toBe(true)
      expect(cookiesSet.get(request)).not.toHaveBeenCalled()
    }
  })

  it("is public: RouteAuthCheck and the walks read @Auth('public') on it", () => {
    expect(
      new Reflector().get<string[]>(
        AUTH_MODE_KEY,
        Routes.prototype.providerWebhook
      )
    ).toEqual(["public"])
  })
})

describe("AccessGuard — scoping a flat route by its item id", () => {
  const workspaceUuid = newUuid()
  const projectId = newId("proj")
  const projectUuid = idToUuid(projectId, "proj")

  function onProject(id: string, extra: Record<string, string> = {}) {
    return requestTo("GET", {}, { params: { projectId: id, ...extra } })
  }

  it("reads the Workspace and Project from the item, and scopes the request to them", async () => {
    const request = onProject(projectId)
    const guard = guardFor("viewer", {
      [projectUuid]: {
        workspaceId: workspaceUuid,
        projectId: projectUuid,
      },
    })
    await expect(
      guard.canActivate(contextFor("noFloor", request))
    ).resolves.toBe(true)
    expect(getWorkspaceContext(request)).toMatchObject({
      workspaceId: workspaceUuid,
      projectId: projectUuid,
      role: "viewer",
    })
  })

  it("answers an unknown item 404, and a foreign one the same 404 before any role", async () => {
    const unknown = guardFor("owner").canActivate(
      contextFor("adminFloor", onProject(projectId))
    )
    await expect(unknown).rejects.toMatchObject({ code: "not_found" })

    const foreign = guardFor(null, {
      [projectUuid]: { workspaceId: newUuid(), projectId: projectUuid },
    }).canActivate(contextFor("adminFloor", onProject(projectId)))
    await expect(foreign).rejects.toMatchObject({ code: "not_found" })
  })

  it("refuses a malformed id, or one of another prefix, as 422 before any lookup", async () => {
    for (const id of ["not-an-id", newId("ws"), newUuid()]) {
      const guard = guardFor("owner")
      await expect(
        guard.canActivate(contextFor("noFloor", onProject(id)))
      ).rejects.toMatchObject({ code: "validation_failed" })
    }
    await expect(
      guardFor("owner").canActivate(
        contextFor(
          "noFloor",
          requestTo("GET", {}, { params: { workspaceId: newUuid() } })
        )
      )
    ).rejects.toMatchObject({ code: "validation_failed" })
  })

  it("scopes a Member or invitation-admin route by its :workspaceId, not the item beside it", async () => {
    const request = requestTo(
      "GET",
      {},
      { params: { workspaceId: WORKSPACE_ID, userId: newId("usr") } }
    )
    await expect(
      guardFor("admin").canActivate(contextFor("adminFloor", request))
    ).resolves.toBe(true)
    expect(getWorkspaceContext(request)?.workspaceId).toBe(
      idToUuid(WORKSPACE_ID, "ws")
    )
  })

  it("leaves a route with no scoping parameter unscoped", async () => {
    const request = requestTo("GET", {}, { params: { token: "abc" } })
    await expect(
      guardFor(null).canActivate(contextFor("noFloor", request))
    ).resolves.toBe(true)
    expect(getWorkspaceContext(request)).toBeUndefined()
  })
})

describe("AccessGuard — the sliding cookie", () => {
  it("re-issues the session's cookie with its remaining lifetime on a route that acts on it", async () => {
    const request = requestTo("GET")
    await expect(
      guardFor("viewer").canActivate(contextFor("noFloor", request))
    ).resolves.toBe(true)
    expect(cookiesSet.get(request)).toHaveBeenCalledWith(
      "acme_session",
      "secret",
      expect.objectContaining({ httpOnly: true, expires: EXPIRES_AT })
    )
  })

  it("leaves the cookie alone on a public route and when there is no session", async () => {
    const signedInPublic = requestTo("GET")
    await guardFor("owner").canActivate(
      contextFor("publicRoute", signedInPublic)
    )
    expect(cookiesSet.get(signedInPublic)).not.toHaveBeenCalled()

    const signedOut = requestTo("GET", {}, { signedIn: false })
    await guardFor(null).canActivate(contextFor("publicRoute", signedOut))
    expect(cookiesSet.get(signedOut)).not.toHaveBeenCalled()
  })
})
