import { randomUUID } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

import type { INestApplication } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"
import {
  BROWSER_MARKER_HEADER,
  BROWSER_MARKER_VALUE,
} from "@acme/shared/constants/app"
import {
  accountSessionSchema,
  auditEventSchema,
  cursorPageSchema,
  envelopeSchema,
  invitationSchema,
  memberSchema,
  projectSchema,
  serviceTokenSchema,
  sessionEnvelopeSchema,
  workspaceSchema,
} from "@acme/shared/schemas"
import { newId } from "@acme/shared/types/ids"
import request from "supertest"
import { z } from "zod"

import { AppModule } from "../src/app.module.js"
import { configureApp } from "../src/app.setup.js"
import { API_BASE_PATH } from "../src/common/api.constants.js"
import { ProblemDetailsFilter } from "../src/common/problems/problem-details.filter.js"
import type { Env } from "../src/config/env.js"
import type { Database } from "../src/database/database.types.js"
import { buildOpenApiDocument } from "../src/swagger.js"
import { onPlan, uuidOf, verifyEmail } from "./builders.js"
import { fixtureDatabase } from "./setup/fixture-database.js"

/**
 * Flat routes, the shared Zod bodies, the envelopes and prefixed ids
 * (ADR-006; architecture 04 § Routes, § Validation, § Pagination and §
 * Invariants; architecture 02 § Resolution), and every response in its
 * shared schema, over HTTP against the real PostgreSQL from `DATABASE_URL`.
 *
 * A Workspace is the scope of a collection and an item is addressed by its
 * id alone; a foreign item is `404` before any role is considered, a
 * malformed id `422`; every list is a keyset page with a signed cursor, and
 * one resource is `{ data }`; and every body is the shared schema, strict.
 *
 * Run it with `pnpm --filter api test:e2e` after `pnpm db:up`
 * (its global setup migrates a database per worker).
 */

const PASSWORD = "correct horse battery staple"

/** The naming registry every path the API serves is named in first. */
const REGISTRY = fileURLToPath(
  new URL("../../../docs/architecture/00-registry.md", import.meta.url)
)

let app: INestApplication
let db: Database
let origin: string

beforeAll(async () => {
  const fixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()

  app = configureApp(fixture.createNestApplication({ logger: false }))
  app.useGlobalFilters(new ProblemDetailsFilter())
  await app.init()

  db = fixtureDatabase()
  origin = app
    .get<ConfigService<Env, true>>(ConfigService)
    .get("CORS_ORIGIN", { infer: true })
    .split(",")[0]!
    .trim()
})

afterAll(async () => {
  await app?.close()
})

type Method = "post" | "patch" | "delete" | "put"

/** A write as `apps/web`'s `api()` sends it: an allowed `Origin` and the marker. */
function write(method: Method, path: string, cookie?: string): request.Test {
  const test = request(app.getHttpServer())
    [method](`${API_BASE_PATH}${path}`)
    .set("Origin", origin)
    .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
  return cookie ? test.set("Cookie", cookie) : test
}

function read(path: string, cookie: string): request.Test {
  return request(app.getHttpServer())
    .get(`${API_BASE_PATH}${path}`)
    .set("Cookie", cookie)
}

/** A signed-up account and every kind of item its home holds, by wire id. */
interface Home {
  cookie: string
  usr: string
  ws: string
  project: string
  invitation: string
  token: string
}

/**
 * A signed-up account whose address is confirmed, so it may invite: its
 * session cookie and its `usr_` id.
 */
async function anAccount(
  name: string
): Promise<{ cookie: string; usr: string }> {
  const email = `e2e-${randomUUID()}@example.com`
  const registered = await write("post", "/auth/register")
    .send({ email, password: PASSWORD, name })
    .expect(201)
  await verifyEmail(db, uuidOf(registered.body.data.user.id as string))
  const cookie = (registered.headers["set-cookie"] as unknown as string[])
    .find((line) => line.startsWith("acme_session="))!
    .split(";")[0]!
  return { cookie, usr: registered.body.data.user.id as string }
}

/**
 * An account's home on Pro, so its audit log and service tokens answer,
 * with a Project, a pending invitation and a service token of its own.
 */
async function aHome(name = "Ada Lovelace"): Promise<Home> {
  const { cookie, usr } = await anAccount(name)
  const session = sessionEnvelopeSchema.parse(
    (await read("/auth/me", cookie).expect(200)).body.data
  )
  const ws = session.workspaces[0]!.id
  await onPlan(db, uuidOf(ws), "pro")

  const project = (
    await write("post", `/workspaces/${ws}/projects`, cookie)
      .send({ name: "Checkout revamp", description: "Guest checkout." })
      .expect(201)
  ).body.data.id as string
  const invitation = (
    await write("post", `/workspaces/${ws}/members`, cookie)
      .send({ email: `e2e-${randomUUID()}@example.com`, role: "viewer" })
      .expect(201)
  ).body.data.id as string
  const token = (
    await write("post", `/workspaces/${ws}/service-tokens`, cookie)
      .send({
        name: "Pipeline",
        scopes: ["projects:read"],
        expires_in_days: 30,
      })
      .expect(201)
  ).body.data.id as string

  return { cookie, usr, ws, project, invitation, token }
}

let ada: Home
let grace: Home

beforeAll(async () => {
  ada = await aHome("Ada Lovelace")
  grace = await aHome("Grace Hopper")
})

describe("the route table (architecture 04 § Invariants)", () => {
  function operations(): { method: string; path: string }[] {
    const document = buildOpenApiDocument(app)
    return Object.entries(document.paths).flatMap(([path, item]) =>
      Object.keys(item)
        .filter((method) =>
          ["get", "post", "patch", "put", "delete"].includes(method)
        )
        .map((method) => ({ method, path }))
    )
  }

  it("has no PUT", () => {
    expect(operations().filter(({ method }) => method === "put")).toEqual([])
  })

  // The registry names every path before the code serves it ("add new names
  // to the registry first"): each one the API serves is a whole path in
  // 00-registry.md, bare or after its method. It runs once the registry is
  // written into `docs/architecture/`.
  it.skipIf(!existsSync(REGISTRY))(
    "serves no path the registry does not name",
    () => {
      const registry = readFileSync(REGISTRY, "utf8")
      const named = new Set(
        [
          ...registry.matchAll(
            /`(?:(?:GET|POST|PATCH|DELETE) )?(?:\/api\/v1)?(\/[^`\s]*)`/g
          ),
        ].map(([, path]) => path)
      )
      const served = new Set(
        operations().map(({ path }) => path.replaceAll(/\{(\w+)\}/g, ":$1"))
      )
      expect([...served].filter((path) => !named.has(path))).toEqual([])
    }
  )

  it("nests only registered membership and service-token items under a Workspace", () => {
    const nested = operations()
      .map(({ path }) => path)
      .filter((path) => /^\/workspaces\/\{workspaceId\}\/[^/]+\/\{/.test(path))
    expect([...new Set(nested)].sort()).toEqual([
      "/workspaces/{workspaceId}/invitations/{invitationId}",
      "/workspaces/{workspaceId}/invitations/{invitationId}/resend",
      "/workspaces/{workspaceId}/members/{userId}",
      "/workspaces/{workspaceId}/service-tokens/{tokenId}",
    ])
  })

  it("serves a Project by its id alone, and its collection under its Workspace", () => {
    const served = new Set(
      operations().map(({ method, path }) => `${method} ${path}`)
    )
    for (const route of [
      "get /workspaces/{workspaceId}/projects",
      "post /workspaces/{workspaceId}/projects",
      "get /projects/{projectId}",
      "patch /projects/{projectId}",
      "delete /projects/{projectId}",
    ]) {
      expect(served, route).toContain(route)
    }
  })

  it("answers the spellings it does not serve 404: a nested item, a PUT and a verb path", async () => {
    for (const [method, path] of [
      ["get", `/workspaces/${ada.ws}/projects/${ada.project}`],
      ["patch", `/workspaces/${ada.ws}/projects/${ada.project}`],
      ["put", `/projects/${ada.project}`],
      ["put", `/workspaces/${ada.ws}`],
      ["post", `/projects/${ada.project}/archive`],
    ] as const) {
      const response =
        method === "get"
          ? await read(path, ada.cookie)
          : await write(method, path, ada.cookie).send({})
      expect(response.status, `${method} ${path}`).toBe(404)
    }
  })
})

describe("scoping a flat route by its item id (architecture 02 § Resolution)", () => {
  it("reads a Project by its id alone", async () => {
    const response = await read(`/projects/${ada.project}`, ada.cookie).expect(
      200
    )
    expect(response.body.data).toMatchObject({
      id: ada.project,
      workspace_id: ada.ws,
    })
  })

  it("answers a Project in another Workspace 404, never 403", async () => {
    const response = await read(
      `/projects/${grace.project}`,
      ada.cookie
    ).expect(404)
    expect(response.body.code).toBe("not_found")
  })

  it("answers a foreign item 404 before any role is considered", async () => {
    // Admin floors, which Ada holds in her own Workspace and not in Grace's.
    for (const [method, path, body] of [
      ["delete", `/projects/${grace.project}`, undefined],
      ["patch", `/projects/${grace.project}`, { archived: true }],
      ["patch", `/workspaces/${grace.ws}`, { name: "Taken over" }],
      [
        "delete",
        `/workspaces/${grace.ws}/invitations/${grace.invitation}`,
        undefined,
      ],
    ] as const) {
      const test = write(method, path, ada.cookie)
      const response = await (body ? test.send(body) : test).expect(404)
      expect(response.body.code, `${method} ${path}`).toBe("not_found")
    }
  })

  it("answers an unknown id 404 and a malformed or mis-prefixed one 422", async () => {
    await read(`/projects/${newId("proj")}`, ada.cookie).expect(404)
    await read(`/workspaces/${newId("ws")}/projects`, ada.cookie).expect(404)
    for (const path of [
      `/projects/${randomUUID()}`,
      `/projects/${ada.ws}`,
      `/workspaces/${randomUUID()}/projects`,
      `/workspaces/${ada.project}/members`,
    ]) {
      const response = await read(path, ada.cookie)
      expect(response.status, path).toBe(422)
      expect(response.body.code).toBe("validation_failed")
    }
    const invitation = await write(
      "delete",
      `/workspaces/${ada.ws}/invitations/${ada.token}`,
      ada.cookie
    ).expect(422)
    expect(invitation.body.errors[0]).toMatchObject({ path: "invitationId" })
  })

  it("reads a path's ids inside the path's Workspace, so another Workspace's is 404", async () => {
    for (const [method, path, body] of [
      [
        "patch",
        `/workspaces/${ada.ws}/members/${grace.usr}`,
        { role: "admin" },
      ],
      ["delete", `/workspaces/${ada.ws}/members/${grace.usr}`, undefined],
      [
        "delete",
        `/workspaces/${ada.ws}/invitations/${grace.invitation}`,
        undefined,
      ],
      [
        "post",
        `/workspaces/${ada.ws}/invitations/${grace.invitation}/resend`,
        undefined,
      ],
      [
        "delete",
        `/workspaces/${ada.ws}/service-tokens/${grace.token}`,
        undefined,
      ],
      ["post", `/workspaces/${ada.ws}/transfer`, { user_id: grace.usr }],
    ] as const) {
      const test = write(method, path, ada.cookie)
      const response = await (body ? test.send(body) : test)
      // Removing someone who is no Member is a removal already done.
      const expected =
        method === "delete" && path.includes("/members/") ? 204 : 404
      expect(response.status, `${method} ${path}`).toBe(expected)
    }
    // And Grace's are as they were.
    const invitations = cursorPageSchema(invitationSchema).parse(
      (
        await read(`/workspaces/${grace.ws}/invitations`, grace.cookie).expect(
          200
        )
      ).body
    ).data
    expect(invitations).toContainEqual(
      expect.objectContaining({ id: grace.invitation, state: "pending" })
    )
    const tokens = cursorPageSchema(serviceTokenSchema).parse(
      (
        await read(
          `/workspaces/${grace.ws}/service-tokens`,
          grace.cookie
        ).expect(200)
      ).body
    ).data
    expect(tokens).toContainEqual(
      expect.objectContaining({ id: grace.token, revoked_at: null })
    )
  })
})

describe("the envelopes (architecture 04 § Pagination)", () => {
  const page = cursorPageSchema(z.unknown())

  it("returns every list as { data, next_cursor, has_more }", async () => {
    for (const path of [
      "/workspaces",
      "/auth/sessions",
      `/workspaces/${ada.ws}/members`,
      `/workspaces/${ada.ws}/invitations`,
      `/workspaces/${ada.ws}/projects`,
      `/workspaces/${ada.ws}/service-tokens`,
      `/workspaces/${ada.ws}/audit-events`,
    ]) {
      const response = await read(path, ada.cookie).expect(200)
      expect(page.safeParse(response.body).success, path).toBe(true)
    }
  })

  it("returns one resource as { data }, with prefixed ids, in the shared shapes", async () => {
    const project = envelopeSchema(projectSchema).parse(
      (await read(`/projects/${ada.project}`, ada.cookie).expect(200)).body
    )
    expect(project.data).toMatchObject({
      id: ada.project,
      workspace_id: ada.ws,
      created_by: ada.usr,
      state: "active",
    })
    const workspace = envelopeSchema(workspaceSchema).parse(
      (await read(`/workspaces/${ada.ws}`, ada.cookie).expect(200)).body
    )
    expect(workspace.data).toMatchObject({ owner_id: ada.usr, plan: "pro" })
    cursorPageSchema(workspaceSchema).parse(
      (await read("/workspaces", ada.cookie).expect(200)).body
    )
    cursorPageSchema(projectSchema).parse(
      (await read(`/workspaces/${ada.ws}/projects`, ada.cookie).expect(200))
        .body
    )
    cursorPageSchema(accountSessionSchema).parse(
      (await read("/auth/sessions", ada.cookie).expect(200)).body
    )
    const tokens = cursorPageSchema(serviceTokenSchema).parse(
      (
        await read(`/workspaces/${ada.ws}/service-tokens`, ada.cookie).expect(
          200
        )
      ).body
    ).data
    expect(tokens.map((token) => token.id)).toEqual([ada.token])
    const events = cursorPageSchema(auditEventSchema).parse(
      (await read(`/workspaces/${ada.ws}/audit-events`, ada.cookie).expect(200))
        .body
    ).data
    expect(events.map((event) => event.workspace_id)).toEqual(
      events.map(() => ada.ws)
    )
    expect(events.map((event) => event.id)).toEqual(
      events.map(() => expect.stringMatching(/^evt_/))
    )
  })

  it("returns a Member with no id and an invitation naming its inviter by usr_ id", async () => {
    const roster = cursorPageSchema(memberSchema).parse(
      (await read(`/workspaces/${ada.ws}/members`, ada.cookie).expect(200)).body
    ).data
    expect(roster).toContainEqual(
      expect.objectContaining({
        workspace_id: ada.ws,
        user_id: ada.usr,
        role: "owner",
      })
    )
    for (const member of roster) expect(member).not.toHaveProperty("id")

    const invited = envelopeSchema(invitationSchema).parse(
      (
        await write("post", `/workspaces/${ada.ws}/members`, ada.cookie)
          .send({ email: `e2e-${randomUUID()}@example.com`, role: "viewer" })
          .expect(201)
      ).body
    ).data
    expect(invited).toMatchObject({
      workspace_id: ada.ws,
      state: "pending",
      invited_by: ada.usr,
      accepted_at: null,
      revoked_at: null,
    })
    const invitations = cursorPageSchema(invitationSchema).parse(
      (await read(`/workspaces/${ada.ws}/invitations`, ada.cookie).expect(200))
        .body
    ).data
    expect(invitations.map((invitation) => invitation.id)).toContain(invited.id)
  })
})

describe("keyset pages and signed cursors (architecture 04 § Pagination)", () => {
  it("walks the Projects two at a time, newest first, with no row twice", async () => {
    const home = await aHome("Hedy Lamarr")
    const made = [home.project]
    for (const name of ["Second", "Third", "Fourth", "Fifth"]) {
      made.push(
        (
          await write("post", `/workspaces/${home.ws}/projects`, home.cookie)
            .send({ name })
            .expect(201)
        ).body.data.id as string
      )
    }

    const seen: string[] = []
    let cursor: string | null = null
    let pages = 0
    do {
      const query: string = cursor ? `&cursor=${cursor}` : ""
      const body = cursorPageSchema(projectSchema).parse(
        (
          await read(
            `/workspaces/${home.ws}/projects?limit=2${query}`,
            home.cookie
          ).expect(200)
        ).body
      )
      expect(body.data.length).toBeLessThanOrEqual(2)
      expect(body.has_more).toBe(body.next_cursor !== null)
      seen.push(...body.data.map((project) => project.id))
      cursor = body.next_cursor
      pages += 1
    } while (cursor && pages < 10)

    expect(pages).toBe(3)
    expect(seen).toEqual([...made].reverse())
  })

  it("refuses a cursor from another list, another filter, another Workspace or an edited one", async () => {
    await write("post", `/workspaces/${ada.ws}/projects`, ada.cookie)
      .send({ name: "Paged" })
      .expect(201)
    const first = (
      await read(`/workspaces/${ada.ws}/projects?limit=1`, ada.cookie).expect(
        200
      )
    ).body.next_cursor as string
    expect(first).toEqual(expect.any(String))

    for (const path of [
      `/workspaces/${ada.ws}/members?limit=1&cursor=${first}`,
      `/workspaces/${ada.ws}/projects?limit=1&include_archived=true&cursor=${first}`,
      `/workspaces/${grace.ws}/projects?limit=1&cursor=${first}`,
      `/workspaces/${ada.ws}/projects?limit=1&cursor=${first.slice(0, -2)}xx`,
    ]) {
      const response = await read(
        path,
        path.includes(grace.ws) ? grace.cookie : ada.cookie
      ).expect(422)
      expect(response.body.errors[0]).toMatchObject({ path: "cursor" })
    }
  })

  it("refuses a page size past MAX_PAGE_SIZE and a query parameter it does not know", async () => {
    await read(`/workspaces/${ada.ws}/projects?limit=101`, ada.cookie).expect(
      422
    )
    await read(`/workspaces/${ada.ws}/projects?limit=0`, ada.cookie).expect(422)
    await read(
      `/workspaces/${ada.ws}/projects?archived=true`,
      ada.cookie
    ).expect(422)
    await read(
      `/workspaces/${ada.ws}/projects?include_archived=yes`,
      ada.cookie
    ).expect(422)
  })
})

describe("bodies are the shared Zod schemas (architecture 04 § Validation)", () => {
  it("refuses an unknown key, a tenant id in the body and null outside .nullable()", async () => {
    for (const body of [
      { name: "Scoped", workspace_id: ada.ws },
      { name: "Old field", color: "#0ea5e9" },
      { name: "Someone else's", created_by: grace.usr },
    ]) {
      const response = await write(
        "post",
        `/workspaces/${ada.ws}/projects`,
        ada.cookie
      )
        .send(body)
        .expect(422)
      expect(response.body.code).toBe("validation_failed")
    }
    await write("patch", `/projects/${ada.project}`, ada.cookie)
      .send({ name: null })
      .expect(422)
    const cleared = await write("patch", `/projects/${ada.project}`, ada.cookie)
      .send({ description: null })
      .expect(200)
    expect(cleared.body.data.description).toBeNull()
  })

  it("writes no plan, owner or id through a Workspace's own routes", async () => {
    for (const [method, path, body] of [
      ["patch", `/workspaces/${ada.ws}`, { plan: "enterprise" }],
      ["patch", `/workspaces/${ada.ws}`, { owner_id: grace.usr }],
      ["post", "/workspaces", { name: "Mine", owner_id: grace.usr }],
      ["post", "/workspaces", { name: "Mine", plan: "enterprise" }],
    ] as const) {
      const refused = await write(method, path, ada.cookie)
        .send(body)
        .expect(422)
      expect(refused.body.code, `${method} ${path}`).toBe("validation_failed")
    }
    const workspace = envelopeSchema(workspaceSchema).parse(
      (await read(`/workspaces/${ada.ws}`, ada.cookie).expect(200)).body
    ).data
    expect(workspace).toMatchObject({ plan: "pro", owner_id: ada.usr })
  })

  it("invites with the shared body, refusing the owner role and an address that is not one", async () => {
    for (const body of [
      { email: `e2e-${randomUUID()}@example.com`, role: "owner" },
      { email: "not an address", role: "viewer" },
      { email: `e2e-${randomUUID()}@example.com` },
    ]) {
      const refused = await write(
        "post",
        `/workspaces/${ada.ws}/members`,
        ada.cookie
      )
        .send(body)
        .expect(422)
      expect(refused.body.code).toBe("validation_failed")
    }
  })

  it("makes a service token only with scopes and a lifetime it offers", async () => {
    for (const body of [
      { name: "Wide", scopes: ["members:write"], expires_in_days: 30 },
      { name: "None", scopes: [], expires_in_days: 30 },
      {
        name: "Twice",
        scopes: ["projects:read", "projects:read"],
        expires_in_days: 30,
      },
      { name: "Forever", scopes: ["projects:read"], expires_in_days: 3650 },
    ]) {
      const refused = await write(
        "post",
        `/workspaces/${ada.ws}/service-tokens`,
        ada.cookie
      )
        .send(body)
        .expect(422)
      expect(refused.body.code, body.name).toBe("validation_failed")
    }
  })
})
