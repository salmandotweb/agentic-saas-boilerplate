import { randomUUID } from "node:crypto"

import type { INestApplication } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"
import {
  BROWSER_MARKER_HEADER,
  BROWSER_MARKER_VALUE,
  IDEMPOTENCY_KEY_HEADER,
} from "@acme/shared/constants/app"
import type { AuditEvent } from "@acme/shared/constants/enums"
import {
  __camel__Schema,
  cursorPageSchema,
  envelopeSchema,
  sessionEnvelopeSchema,
} from "@acme/shared/schemas"
import { uuidToId } from "@acme/shared/types/ids"
import { and, eq } from "drizzle-orm"
import request from "supertest"

import { AppModule } from "../src/app.module.js"
import { configureApp } from "../src/app.setup.js"
import { API_BASE_PATH } from "../src/common/api.constants.js"
import { ProblemDetailsFilter } from "../src/common/problems/problem-details.filter.js"
import type { Env } from "../src/config/env.js"
import type { Database } from "../src/database/database.types.js"
import type { MemberRole } from "../src/database/schema/enums.js"
import {
  __camels__,
  auditEvents,
  members,
} from "../src/database/schema/index.js"
import { aServiceTokenIn, uuidOf, verifyEmail } from "./builders.js"
import { fixtureDatabase } from "./setup/fixture-database.js"
import { listening } from "./setup/listening.js"

/**
 * __Humans__ over HTTP against the real PostgreSQL from `DATABASE_URL`: the
 * shared shape, the keyset list, the role floors (a `viewer` reads, a
 * `member` writes), the audit events, and the first guarantee — another
 * Workspace's row answers `404`, never `403` and never its content.
 *
 * Run it with `pnpm --filter api test:e2e` after `pnpm db:up`
 * (its global setup migrates a database per worker).
 */

const PASSWORD = "correct horse battery staple"

let app: INestApplication
let db: Database
let origin: string

beforeAll(async () => {
  const fixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()

  app = configureApp(fixture.createNestApplication({ logger: false }))
  app.useGlobalFilters(new ProblemDetailsFilter())
  await listening(app)

  db = fixtureDatabase()
  const config = app.get<ConfigService<Env, true>>(ConfigService)
  origin = config.get("CORS_ORIGIN", { infer: true }).split(",")[0]!.trim()
})

afterAll(async () => {
  await app?.close()
})

/** A write as `apps/web`'s `api()` sends it: an allowed `Origin` and the marker. */
function write(
  method: "post" | "patch" | "delete",
  path: string,
  cookie: string
): request.Test {
  return request(app.getHttpServer())
    [method](`${API_BASE_PATH}${path}`)
    .set("Origin", origin)
    .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
    .set("Cookie", cookie)
}

function read(path: string, cookie: string): request.Test {
  return request(app.getHttpServer())
    .get(`${API_BASE_PATH}${path}`)
    .set("Cookie", cookie)
}

interface Account {
  cookie: string
  /** The User's UUID. */
  userId: string
  /** The Workspace this account acts in: its UUID. */
  workspaceId: string
  /** The same Workspace's `ws_` id, which paths carry. */
  ws: string
}

/** A signed-up account whose address is confirmed. */
async function signUp(name = "Ada Lovelace"): Promise<Account> {
  const response = await request(app.getHttpServer())
    .post(`${API_BASE_PATH}/auth/register`)
    .set("Origin", origin)
    .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
    .send({
      email: `e2e-${randomUUID()}@example.com`,
      password: PASSWORD,
      name,
    })
    .expect(201)
  await verifyEmail(db, uuidOf(response.body.data.user.id as string))
  const cookie = (response.headers["set-cookie"] as unknown as string[])
    .find((line) => line.startsWith("acme_session="))!
    .split(";")[0]!
  const envelope = sessionEnvelopeSchema.parse(
    (await read("/auth/me", cookie).expect(200)).body.data
  )
  const ws = envelope.workspaces[0]!.id
  return {
    cookie,
    userId: uuidOf(response.body.data.user.id as string),
    workspaceId: uuidOf(ws),
    ws,
  }
}

/** Another account, a Member of `owner`'s Workspace at `role`, acting in it. */
async function aMemberOf(owner: Account, role: MemberRole): Promise<Account> {
  const member = await signUp("Sam Okoro")
  await db
    .insert(members)
    .values({ workspaceId: owner.workspaceId, userId: member.userId, role })
  return { ...member, workspaceId: owner.workspaceId, ws: owner.ws }
}

/** Creates one over HTTP; the response, so a test can expect a refusal. */
function create(account: Account, name: string): request.Test {
  return write(
    "post",
    `/workspaces/${account.ws}/__kebabs__`,
    account.cookie
  ).send({ name })
}

/** One created over HTTP: its wire id. */
async function created(account: Account, name: string): Promise<string> {
  const response = await create(account, name).expect(201)
  return response.body.data.id as string
}

function entries(workspaceId: string, event: AuditEvent) {
  return db
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.workspaceId, workspaceId),
        eq(auditEvents.event, event)
      )
    )
}

describe("creating __a__ __human__", () => {
  it("answers 201 with it in its shared shape, created by the caller", async () => {
    const owner = await signUp()

    const response = await create(owner, "First one").expect(201)

    const item = envelopeSchema(__camel__Schema).parse(response.body).data
    expect(item).toMatchObject({
      workspace_id: owner.ws,
      name: "First one",
      created_by: uuidToId(owner.userId, "usr"),
    })
    const detail = await read(`/__kebabs__/${item.id}`, owner.cookie).expect(
      200
    )
    expect(detail.body.data).toEqual(item)
  })

  it("records `__snake__.created` with the row's id and nothing personal", async () => {
    const owner = await signUp()

    const id = await created(owner, "Audited")

    const events = await entries(owner.workspaceId, "__snake__.created")
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      actorType: "user",
      actorId: owner.userId,
      payload: { __snake___id: uuidOf(id) },
    })
  })

  it("answers a retry with the same Idempotency-Key with the first row, and creates no second", async () => {
    const owner = await signUp()
    const key = randomUUID()

    const first = await create(owner, "Once")
      .set(IDEMPOTENCY_KEY_HEADER, key)
      .expect(201)
    const second = await create(owner, "Once")
      .set(IDEMPOTENCY_KEY_HEADER, key)
      .expect(201)

    expect(second.body).toEqual(first.body)
    const rows = await db
      .select()
      .from(__camels__)
      .where(eq(__camels__.workspaceId, owner.workspaceId))
    expect(rows).toHaveLength(1)
  })

  it("refuses a body with no name, or with a key it does not know, as 422", async () => {
    const owner = await signUp()

    await write("post", `/workspaces/${owner.ws}/__kebabs__`, owner.cookie)
      .send({})
      .expect(422)
    await write("post", `/workspaces/${owner.ws}/__kebabs__`, owner.cookie)
      .send({ name: "Extra", workspace_id: owner.ws })
      .expect(422)
  })
})

describe("listing __humans__", () => {
  it("returns one keyset page, newest first, as { data, next_cursor, has_more }", async () => {
    const owner = await signUp()
    const older = await created(owner, "Older")
    const newer = await created(owner, "Newer")

    const response = await read(
      `/workspaces/${owner.ws}/__kebabs__`,
      owner.cookie
    ).expect(200)

    const page = cursorPageSchema(__camel__Schema).parse(response.body)
    expect(page.data.map((item) => item.id)).toEqual([newer, older])
    expect(page.has_more).toBe(false)
    expect(page.next_cursor).toBeNull()
  })

  it("walks two at a time with no row twice", async () => {
    const owner = await signUp()
    const ids = [
      await created(owner, "One"),
      await created(owner, "Two"),
      await created(owner, "Three"),
    ]

    const first = cursorPageSchema(__camel__Schema).parse(
      (
        await read(
          `/workspaces/${owner.ws}/__kebabs__?limit=2`,
          owner.cookie
        ).expect(200)
      ).body
    )
    expect(first.has_more).toBe(true)
    const second = cursorPageSchema(__camel__Schema).parse(
      (
        await read(
          `/workspaces/${owner.ws}/__kebabs__?limit=2&cursor=${encodeURIComponent(first.next_cursor!)}`,
          owner.cookie
        ).expect(200)
      ).body
    )

    expect(
      [...first.data, ...second.data].map((item) => item.id)
    ).toEqual([...ids].reverse())
    expect(second.has_more).toBe(false)
  })
})

describe("changing and deleting __a__ __human__", () => {
  it("renames it with a merge-patch and refuses a key it does not know", async () => {
    const owner = await signUp()
    const id = await created(owner, "Draft")

    const renamed = await write("patch", `/__kebabs__/${id}`, owner.cookie)
      .send({ name: "Final" })
      .expect(200)
    expect(renamed.body.data).toMatchObject({ id, name: "Final" })

    await write("patch", `/__kebabs__/${id}`, owner.cookie)
      .send({ workspace_id: owner.ws })
      .expect(422)
  })

  it("deletes it for good, and keeps the audit event", async () => {
    const owner = await signUp()
    const id = await created(owner, "Short-lived")

    await write("delete", `/__kebabs__/${id}`, owner.cookie).expect(204)

    await read(`/__kebabs__/${id}`, owner.cookie).expect(404)
    const events = await entries(owner.workspaceId, "__snake__.deleted")
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      payload: { __snake___id: uuidOf(id) },
    })
  })
})

describe("the role floors", () => {
  it("lets a viewer read and refuses every write with 403", async () => {
    const owner = await signUp()
    const viewer = await aMemberOf(owner, "viewer")
    const id = await created(owner, "Read-only to a viewer")

    await read(`/workspaces/${owner.ws}/__kebabs__`, viewer.cookie).expect(200)
    await read(`/__kebabs__/${id}`, viewer.cookie).expect(200)

    await create(viewer, "Not allowed").expect(403)
    await write("patch", `/__kebabs__/${id}`, viewer.cookie)
      .send({ name: "Not allowed" })
      .expect(403)
    await write("delete", `/__kebabs__/${id}`, viewer.cookie).expect(403)
  })

  it("lets a member create, rename and delete", async () => {
    const owner = await signUp()
    const member = await aMemberOf(owner, "member")

    const id = await created(member, "A member's")
    await write("patch", `/__kebabs__/${id}`, member.cookie)
      .send({ name: "Renamed" })
      .expect(200)
    await write("delete", `/__kebabs__/${id}`, member.cookie).expect(204)
  })
})

describe("tenant isolation", () => {
  it("answers another Workspace's row 404 on every route, and keeps it out of the list", async () => {
    const ada = await signUp("Ada Lovelace")
    const grace = await signUp("Grace Hopper")
    const id = await created(ada, "Ada's")

    await read(`/__kebabs__/${id}`, grace.cookie).expect(404)
    await write("patch", `/__kebabs__/${id}`, grace.cookie)
      .send({ name: "Taken" })
      .expect(404)
    await write("delete", `/__kebabs__/${id}`, grace.cookie).expect(404)

    const hers = await read(
      `/workspaces/${grace.ws}/__kebabs__`,
      grace.cookie
    ).expect(200)
    expect(hers.body.data).toEqual([])
    await read(`/workspaces/${ada.ws}/__kebabs__`, grace.cookie).expect(404)
    await write("post", `/workspaces/${ada.ws}/__kebabs__`, grace.cookie)
      .send({ name: "Planted" })
      .expect(404)

    // Ada's Workspace holds what she made, unchanged, and nothing else.
    const rows = await db
      .select()
      .from(__camels__)
      .where(eq(__camels__.workspaceId, ada.workspaceId))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: uuidOf(id), name: "Ada's" })
  })

  it("refuses a service token on every route, whatever its scopes", async () => {
    // These are session routes until one is given a token scope
    // (`@Auth("session", "token")` and `@TokenScope`, as Projects has).
    const owner = await signUp()
    const id = await created(owner, "Kept")
    const { token } = await aServiceTokenIn(db, {
      workspaceId: owner.workspaceId,
      createdBy: owner.userId,
      scopes: ["projects:read"],
    })
    const bearer = (
      method: "get" | "post" | "patch" | "delete",
      path: string
    ): request.Test =>
      request(app.getHttpServer())
        [method](`${API_BASE_PATH}${path}`)
        .set("Authorization", `Bearer ${token}`)

    await bearer("get", `/workspaces/${owner.ws}/__kebabs__`).expect(403)
    await bearer("post", `/workspaces/${owner.ws}/__kebabs__`)
      .send({ name: "By token" })
      .expect(403)
    await bearer("get", `/__kebabs__/${id}`).expect(403)
    await bearer("patch", `/__kebabs__/${id}`)
      .send({ name: "By token" })
      .expect(403)
    await bearer("delete", `/__kebabs__/${id}`).expect(403)

    const rows = await db
      .select()
      .from(__camels__)
      .where(eq(__camels__.workspaceId, owner.workspaceId))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ name: "Kept" })
  })

  it("answers an unknown id 404 and a malformed or mis-prefixed one 422", async () => {
    const owner = await signUp()

    await read(
      `/__kebabs__/${uuidToId(randomUUID(), "__prefix__")}`,
      owner.cookie
    ).expect(404)
    await read("/__kebabs__/not-an-id", owner.cookie).expect(422)
    await read(`/__kebabs__/${owner.ws}`, owner.cookie).expect(422)
  })
})
