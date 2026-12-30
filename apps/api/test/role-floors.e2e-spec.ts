import { randomUUID } from "node:crypto"

import type { INestApplication } from "@nestjs/common"
import { RequestMethod } from "@nestjs/common"
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from "@nestjs/common/constants"
import { ConfigService } from "@nestjs/config"
import { DiscoveryService, MetadataScanner, Reflector } from "@nestjs/core"
import { Test } from "@nestjs/testing"
import {
  BROWSER_MARKER_HEADER,
  BROWSER_MARKER_VALUE,
} from "@acme/shared/constants/app"
import { MEMBER_ROLE } from "@acme/shared/constants/enums"
import { uuidToId } from "@acme/shared/types/ids"
import request from "supertest"

import { AppModule } from "../src/app.module.js"
import { configureApp } from "../src/app.setup.js"
import { API_BASE_PATH } from "../src/common/api.constants.js"
import { SCOPING_PARAMS } from "../src/common/auth/access.guard.js"
import {
  AUTH_MODE_KEY,
  type AuthMode,
} from "../src/common/auth/auth.decorator.js"
import { ROLES_KEY } from "../src/common/auth/roles.decorator.js"
import { ProblemDetailsFilter } from "../src/common/problems/problem-details.filter.js"
import type { Env } from "../src/config/env.js"
import type { MemberRole } from "../src/database/schema/enums.js"
import { members } from "../src/database/schema/index.js"
import { atLeast } from "../src/modules/workspaces/core/roles.js"
import { WorkspacesService } from "../src/modules/workspaces/workspaces.service.js"
import { buildOpenApiDocument } from "../src/swagger.js"
import { onPlan, uuidOf, verifyEmail } from "./builders.js"
import { fixtureDatabase } from "./setup/fixture-database.js"

/**
 * The role floor, walked (scope 02, "Members, the four roles, role floors";
 * architecture 02 § Minimum role per operation; architecture 08 § Tenant
 * isolation). The routes are not listed here: they are read from Nest's own
 * route metadata — every handler, its path, its `@Roles()` floor and its
 * success status — so a route added tomorrow is walked tomorrow. Each route
 * the guard scopes is called by all four roles of one Workspace: below the
 * floor the guard answers `403` naming the floor, and at or above it the
 * handler runs to its own success status. A route without `@Roles()` is the
 * `viewer` floor, so all four reach it.
 *
 * What is written here is only what a route needs to succeed: a body for
 * each route that takes one (the OpenAPI document says which, and a new one
 * without a body here fails), the Member a `:userId` names, and the one
 * outcome that is not a success by design. A write at or above its floor
 * gets a Workspace of its own, so no case depends on another's leftovers.
 *
 * Run it with `pnpm --filter api test:e2e`.
 */

const PASSWORD = "correct horse battery staple"

type Method = "get" | "post" | "patch" | "put" | "delete"

/** A handler as Nest serves it, read from its decorators. */
interface ServedRoute {
  /** `patch /workspaces/:workspaceId`, the key the tables below use. */
  key: string
  method: Method
  path: string
  handler: string
  modes: AuthMode[]
  /** `@Roles()`, or undefined: the `viewer` floor. */
  roles: MemberRole | undefined
  /** `@HttpCode()`, else Nest's default: `201` for a `POST`, `200` otherwise. */
  status: number
}

const app = await bootApp()
const db = fixtureDatabase()
const origin = app
  .get<ConfigService<Env, true>>(ConfigService)
  .get("CORS_ORIGIN", { infer: true })
  .split(",")[0]!
  .trim()

const SERVED = servedRoutes(app)
/** The routes the guard scopes to a Workspace, which is where a floor applies. */
const WALKED = SERVED.filter((route) => isScoped(route.path))

afterAll(async () => {
  await app.close()
})

async function bootApp(): Promise<INestApplication> {
  const fixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()
  const booted = configureApp(fixture.createNestApplication({ logger: false }))
  booted.useGlobalFilters(new ProblemDetailsFilter())
  await booted.init()
  return booted
}

/** Every route handler, as `RouteAuthCheck` finds them. */
function servedRoutes(nest: INestApplication): ServedRoute[] {
  const discovery = nest.get(DiscoveryService, { strict: false })
  const reflector = nest.get(Reflector, { strict: false })
  const scanner = new MetadataScanner()
  const routes: ServedRoute[] = []
  for (const wrapper of discovery.getControllers()) {
    const { instance, metatype } = wrapper
    if (!instance || !metatype) continue
    const base = firstPath(reflector.get(PATH_METADATA, metatype))
    const prototype = Object.getPrototypeOf(instance) as Record<string, unknown>
    for (const name of scanner.getAllMethodNames(prototype)) {
      const handler = prototype[name]
      if (typeof handler !== "function") continue
      const own = reflector.get<string | string[] | undefined>(
        PATH_METADATA,
        handler
      )
      if (own === undefined) continue
      const verb = reflector.get<RequestMethod>(METHOD_METADATA, handler)
      const method = RequestMethod[verb].toLowerCase() as Method
      const path = `/${[base, firstPath(own)].join("/")}`
        .replace(/\/+/g, "/")
        .replace(/(.)\/$/, "$1")
      const context = [handler, metatype]
      routes.push({
        key: `${method} ${path}`,
        method,
        path,
        handler: `${metatype.name}.${name}`,
        modes:
          reflector.getAllAndOverride<AuthMode[]>(AUTH_MODE_KEY, context) ?? [],
        roles: reflector.getAllAndOverride<MemberRole | undefined>(
          ROLES_KEY,
          context
        ),
        status:
          reflector.get<number | undefined>(HTTP_CODE_METADATA, handler) ??
          (method === "post" ? 201 : 200),
      })
    }
  }
  return routes.sort((a, b) => a.key.localeCompare(b.key))
}

function firstPath(path: string | string[] | undefined): string {
  return (Array.isArray(path) ? path[0] : path) ?? ""
}

/** `AccessGuard.resolveScope`'s rule: `:workspaceId`, or one scoping item id. */
function isScoped(path: string): boolean {
  return ["workspaceId", ...Object.keys(SCOPING_PARAMS)].some((param) =>
    path.split("/").includes(`:${param}`)
  )
}

/**
 * A refusal's two halves, spelled out here rather than built by the function
 * under test: who may, for each floor, and what a caller below it is.
 */
const WHO_MAY: Record<MemberRole, string> = {
  viewer: "viewers, members, admins and the owner",
  member: "members, admins and the owner",
  admin: "admins and the owner",
  owner: "the owner",
}
const A_ROLE: Record<MemberRole, string> = {
  viewer: "a viewer",
  member: "a member",
  admin: "an admin",
  owner: "the owner",
}

function floorOf(route: ServedRoute): MemberRole {
  return route.roles ?? "viewer"
}

/** `/workspaces/{workspaceId}` for `/workspaces/:workspaceId`. */
function openApiPath(path: string): string {
  return path.replace(/:(\w+)/g, "{$1}")
}

// —— the four roles, and a Workspace they hold them in ————————————————————————

interface Account {
  cookie: string
  /** The `usr_` id. */
  usr: string
}

const people = {} as Record<MemberRole, Account>

beforeAll(async () => {
  for (const role of MEMBER_ROLE) {
    people[role] = await anAccount(`Walking ${role}`)
  }
})

function freshEmail(): string {
  return `e2e-${randomUUID()}@example.com`
}

function call(method: Method, path: string, cookie: string): request.Test {
  const test = request(app.getHttpServer())
    [method](`${API_BASE_PATH}${path}`)
    .set("Cookie", cookie)
  // A write carries the CSRF pair, as `apps/web`'s `api()` sends it.
  return method === "get"
    ? test
    : test
        .set("Origin", origin)
        .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
}

/**
 * A signed-up account whose address is confirmed, so the invite routes
 * answer each role by its floor rather than by `email_unverified`.
 */
async function anAccount(name: string): Promise<Account> {
  const registered = await call("post", "/auth/register", "")
    .send({ email: freshEmail(), password: PASSWORD, name })
    .expect(201)
  await verifyEmail(db, uuidOf(registered.body.data.user.id as string))
  const cookie = (registered.headers["set-cookie"] as unknown as string[])
    .find((line) => line.startsWith("acme_session="))!
    .split(";")[0]!
  return { cookie, usr: registered.body.data.user.id as string }
}

/**
 * A Workspace made as sign-up makes one, owned by `people.owner`, with the
 * other three as Members in the role each is named for. It is on Pro, so no
 * plan limit or missing feature answers `403` at or above a floor: those
 * refusals are scope 06's, proved in `invitations.e2e-spec.ts`,
 * `projects.e2e-spec.ts`, `audit.e2e-spec.ts` and
 * `oauth-and-tokens.e2e-spec.ts`. The items a route addresses are made on
 * first use, through the API, by the owner.
 */
class Staffed {
  private readonly made = new Map<string, Promise<unknown>>()

  private constructor(readonly ws: string) {}

  static async create(): Promise<Staffed> {
    const workspaces = app.get(WorkspacesService)
    const home = await workspaces.inNewWorkspace((_tx, id) =>
      workspaces.createHome({
        id,
        name: "Role walk",
        ownerId: uuidOf(people.owner.usr),
      })
    )
    await db.insert(members).values(
      MEMBER_ROLE.filter((role) => role !== "owner").map((role) => ({
        workspaceId: home.id,
        userId: uuidOf(people[role].usr),
        role,
      }))
    )
    await onPlan(db, home.id, "pro")
    return new Staffed(uuidToId(home.id, "ws"))
  }

  private once<T>(name: string, make: () => Promise<T>): Promise<T> {
    if (!this.made.has(name)) this.made.set(name, make())
    return this.made.get(name) as Promise<T>
  }

  private async created(path: string, body: object): Promise<string> {
    const response = await call("post", path, people.owner.cookie)
      .send(body)
      .expect(201)
    return response.body.data.id as string
  }

  project(): Promise<string> {
    return this.once("project", () =>
      this.created(`/workspaces/${this.ws}/projects`, { name: "Walked" })
    )
  }

  /** A pending invitation. */
  invitation(): Promise<string> {
    return this.once("invitation", () =>
      this.created(`/workspaces/${this.ws}/members`, {
        email: freshEmail(),
        role: "viewer",
      })
    )
  }

  serviceToken(): Promise<string> {
    return this.once("service-token", () =>
      this.created(`/workspaces/${this.ws}/service-tokens`, {
        name: "Role walk token",
        scopes: ["projects:read"],
        expires_in_days: 30,
      })
    )
  }

  /** A queued AI generation (scope 07); no worker runs it here. */
  generation(): Promise<string> {
    return this.once("generation", () =>
      this.created(`/workspaces/${this.ws}/ai-generations`, {
        prompt: "A walked prompt.",
      })
    )
  }

  /** A chat conversation (scope 11), with no message yet. */
  conversation(): Promise<string> {
    return this.once("conversation", () =>
      this.created(`/workspaces/${this.ws}/conversations`, {
        title: "Walked",
      })
    )
  }

  /**
   * A message sent to the conversation, and the reply queued for it; no
   * worker runs it here, so the reply stays `queued` until a case stops it.
   */
  private sent(): Promise<{ message: string; reply: string }> {
    return this.once("sent", async () => {
      const response = await call(
        "post",
        `/conversations/${await this.conversation()}/messages`,
        people.owner.cookie
      )
        .send({ content: "A walked message." })
        .expect(201)
      return {
        message: response.body.data.message.id as string,
        reply: response.body.data.reply.id as string,
      }
    })
  }

  /** The Member's message: settled as it is stored. */
  async sentMessage(): Promise<string> {
    return (await this.sent()).message
  }

  /** The message's reply, `queued`. */
  async queuedReply(): Promise<string> {
    return (await this.sent()).reply
  }

  /** The reply once the owner has stopped it: the one a retry may replace. */
  stoppedReply(): Promise<string> {
    return this.once("stopped-reply", async () => {
      const reply = await this.queuedReply()
      await call("post", `/messages/${reply}/cancel`, people.owner.cookie)
        .send({})
        .expect(200)
      return reply
    })
  }
}

/** Resolves a path parameter from the Workspace the case runs in. */
type ParamResolver = (
  staffed: Staffed,
  caller: MemberRole
) => string | Promise<string>

const PARAMS: Record<string, ParamResolver> = {
  workspaceId: (staffed) => staffed.ws,
  projectId: (staffed) => staffed.project(),
  invitationId: (staffed) => staffed.invitation(),
  tokenId: (staffed) => staffed.serviceToken(),
  generationId: (staffed) => staffed.generation(),
  conversationId: (staffed) => staffed.conversation(),
}

/**
 * The message a `:messageId` names, per route, because the service reads
 * where it stands (scope 11): a read and a stream take the Member's own
 * message, which is settled, so its stream answers `done` at once rather
 * than staying open for a reply no worker here will write; a stop takes the
 * `queued` reply; a retry takes a reply that was stopped.
 */
const MESSAGE_PARAM: Record<string, ParamResolver> = {
  "get /messages/:messageId": (staffed) => staffed.sentMessage(),
  "get /messages/:messageId/stream": (staffed) => staffed.sentMessage(),
  "post /messages/:messageId/cancel": (staffed) => staffed.queuedReply(),
  "post /messages/:messageId/retry": (staffed) => staffed.stoppedReply(),
}

/**
 * The Member a `:userId` names, per route, because the service reads it: a
 * re-role of the `viewer` (whom every role at `admin` may re-role), and
 * leaving, which is removing yourself — removing someone else asks
 * `member:remove` of the caller as well (architecture 02), past this route's
 * `viewer` floor: `members.e2e-spec.ts`'s "removing another Member asks
 * member:remove" walks it with the four roles, `403` from the service for a
 * `viewer` and a `member`, `204` for an `admin` and the `owner`.
 */
const USER_PARAM: Record<string, ParamResolver> = {
  "patch /workspaces/:workspaceId/members/:userId": () => people.viewer.usr,
  "delete /workspaces/:workspaceId/members/:userId": (_, caller) =>
    people[caller].usr,
}

/**
 * A body per route that takes one, each valid for every role at or above
 * the route's floor. `archived` is never sent on a `PATCH`: it asks
 * `project:manage` or more of the caller (architecture 02), a finer check
 * `projects.e2e-spec.ts` proves.
 */
const BODIES: Record<string, (staffed: Staffed) => object | Promise<object>> = {
  "post /workspaces/:workspaceId/service-tokens": () => ({
    name: "Walked token",
    scopes: ["projects:read"],
    expires_in_days: 30,
  }),
  "patch /workspaces/:workspaceId": () => ({ name: "Walked workspace" }),
  "post /workspaces/:workspaceId/transfer": () => ({
    user_id: people.admin.usr,
  }),
  "post /workspaces/:workspaceId/members": () => ({
    email: freshEmail(),
    role: "viewer",
  }),
  "patch /workspaces/:workspaceId/members/:userId": () => ({
    role: "member",
  }),
  "post /workspaces/:workspaceId/projects": () => ({ name: "Walked project" }),
  "patch /projects/:projectId": () => ({ description: "Walked." }),
  "post /workspaces/:workspaceId/ai-generations": () => ({
    prompt: "A walked prompt.",
  }),
  "post /workspaces/:workspaceId/billing/checkout": () => ({
    plan: "pro",
    interval: "month",
  }),
  "post /workspaces/:workspaceId/conversations": () => ({
    title: "Walked conversation",
  }),
  "patch /conversations/:conversationId": () => ({ title: "Walked again" }),
  "post /conversations/:conversationId/messages": () => ({
    content: "A walked message.",
  }),
}

/**
 * At or above the floor, the answers that are not the route's success —
 * each a rule of the domain, not of the floor.
 */
const OUTCOMES: Record<
  string,
  Partial<Record<MemberRole, { status: number; code: string }>>
> = {
  // The owner is the one Member who cannot leave: they transfer first
  // (scope 02; `members.e2e-spec.ts`).
  "delete /workspaces/:workspaceId/members/:userId": {
    owner: { status: 409, code: "conflict" },
  },
  // Billing is not set up in these suites (`worker-database.ts`), so the
  // owner the floor admits is answered that the provider is missing (scope
  // 06); `billing.e2e-spec.ts` walks both routes with it set up.
  "post /workspaces/:workspaceId/billing/checkout": {
    owner: { status: 409, code: "provider_unavailable" },
  },
  "post /workspaces/:workspaceId/billing/portal": {
    owner: { status: 409, code: "provider_unavailable" },
  },
}

/** Operations whose OpenAPI entry declares a request body. */
const TAKES_BODY = new Set(
  Object.entries(buildOpenApiDocument(app).paths).flatMap(([path, item]) =>
    Object.entries(item as Record<string, { requestBody?: unknown }>)
      .filter(([, operation]) => operation?.requestBody !== undefined)
      .map(([method]) => `${method} ${path}`)
  )
)

async function pathFor(
  route: ServedRoute,
  staffed: Staffed,
  caller: MemberRole
): Promise<string> {
  let path = route.path
  for (const [, param] of route.path.matchAll(/:(\w+)/g)) {
    const resolve =
      param === "userId"
        ? USER_PARAM[route.key]
        : param === "messageId"
          ? MESSAGE_PARAM[route.key]
          : PARAMS[param as string]
    if (!resolve) {
      throw new Error(
        `${route.key}: no value for :${param}; add it to PARAMS, USER_PARAM or MESSAGE_PARAM.`
      )
    }
    path = path.replace(`:${param}`, await resolve(staffed, caller))
  }
  return path
}

async function send(
  route: ServedRoute,
  staffed: Staffed,
  caller: MemberRole
): Promise<request.Response> {
  const path = await pathFor(route, staffed, caller)
  const test = call(route.method, path, people[caller].cookie)
  if (route.method === "get") return test
  const body = BODIES[route.key]
  return test.send(body ? await body(staffed) : {})
}

/** Built on first use, for every read and every refusal below a floor. */
let shared: Promise<Staffed> | undefined
function sharedWorkspace(): Promise<Staffed> {
  shared ??= Staffed.create()
  return shared
}

describe("the routes the walk reads (architecture 04 § Invariants)", () => {
  it("are the operations the OpenAPI document lists, no more and no fewer", () => {
    const documented = Object.entries(buildOpenApiDocument(app).paths).flatMap(
      ([path, item]) =>
        Object.keys(item as object)
          .filter((method) =>
            ["get", "post", "patch", "put", "delete"].includes(method)
          )
          .map((method) => `${method} ${path}`)
    )
    const served = SERVED.map(
      (route) => `${route.method} ${openApiPath(route.path)}`
    )
    expect(served.sort()).toEqual(documented.sort())
  })

  it("put @Roles() only on a session route the guard scopes, where a floor can apply", () => {
    const unenforceable = SERVED.filter(
      (route) =>
        route.roles !== undefined &&
        (!isScoped(route.path) || !route.modes.includes("session"))
    )
    expect(unenforceable.map((route) => route.key)).toEqual([])
  })

  it("hold every floor there is, so none goes unwalked", () => {
    expect(new Set(WALKED.map(floorOf))).toEqual(new Set(MEMBER_ROLE))
  })

  it("have a body here for each route whose OpenAPI entry takes one", () => {
    const missing = WALKED.filter(
      (route) =>
        TAKES_BODY.has(`${route.method} ${openApiPath(route.path)}`) &&
        !BODIES[route.key]
    )
    expect(missing.map((route) => route.key)).toEqual([])
  })
})

describe.each(WALKED.map((route) => [route.key, route] as const))(
  "%s",
  (_, route) => {
    const floor = floorOf(route)
    const below = MEMBER_ROLE.filter((role) => !atLeast(role, floor))

    // The `viewer` floor has nobody below it.
    if (below.length > 0) {
      it.each(below)(
        `refuses the %s: 403 below the ${floor} floor`,
        async (caller) => {
          const response = await send(route, await sharedWorkspace(), caller)
          expect(response.status).toBe(403)
          expect(response.body).toMatchObject({
            code: "forbidden",
            detail: `Only ${WHO_MAY[floor]} can do this. You're ${A_ROLE[caller]}.`,
          })
        }
      )
    }

    it.each(MEMBER_ROLE.filter((role) => atLeast(role, floor)))(
      `lets the %s through at or above the ${floor} floor`,
      async (caller) => {
        // A write changes what it acts on, so it gets a Workspace of its own.
        const staffed =
          route.method === "get"
            ? await sharedWorkspace()
            : await Staffed.create()
        const response = await send(route, staffed, caller)
        const expected = OUTCOMES[route.key]?.[caller]
        expect(response.status, JSON.stringify(response.body)).not.toBe(403)
        if (expected) {
          expect(response.status).toBe(expected.status)
          expect(response.body.code).toBe(expected.code)
        } else {
          expect(response.status, JSON.stringify(response.body)).toBe(
            route.status
          )
        }
      }
    )
  }
)
