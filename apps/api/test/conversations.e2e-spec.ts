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
import { DEFAULT_MODEL_BINDING } from "@acme/shared/constants/models"
import {
  conversationSchema,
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
  auditEvents,
  conversations,
  members,
  messageChunks,
  messages,
} from "../src/database/schema/index.js"
import { aServiceTokenIn, uuidOf, verifyEmail } from "./builders.js"
import { fixtureDatabase } from "./setup/fixture-database.js"
import { listening } from "./setup/listening.js"

/**
 * Chat conversations (scope 11) over HTTP against the real PostgreSQL from
 * `DATABASE_URL`: the shared shape, the list by last activity, the role
 * floors (a `viewer` reads, a `member` writes), the audit events, what a
 * deletion leaves behind, and the first guarantee — another Workspace's row
 * answers `404`, never `403` and never its content. The messages inside a
 * conversation are `chat-messages.e2e-spec.ts`'s.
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
function create(account: Account, title: string): request.Test {
  return write(
    "post",
    `/workspaces/${account.ws}/conversations`,
    account.cookie
  ).send({ title })
}

/** One created over HTTP: its wire id. */
async function created(account: Account, title: string): Promise<string> {
  const response = await create(account, title).expect(201)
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

describe("creating a conversation", () => {
  it("answers 201 with it in its shared shape, created by the caller", async () => {
    const owner = await signUp()

    const response = await create(owner, "First one").expect(201)

    const item = envelopeSchema(conversationSchema).parse(response.body).data
    expect(item).toMatchObject({
      workspace_id: owner.ws,
      title: "First one",
      model: DEFAULT_MODEL_BINDING,
      created_by: uuidToId(owner.userId, "usr"),
    })
    const detail = await read(`/conversations/${item.id}`, owner.cookie).expect(
      200
    )
    expect(detail.body.data).toEqual(item)
  })

  it("records `conversation.created` with the row's id and nothing personal", async () => {
    const owner = await signUp()

    const id = await created(owner, "Audited")

    const events = await entries(owner.workspaceId, "conversation.created")
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      actorType: "user",
      actorId: owner.userId,
      payload: { conversation_id: uuidOf(id) },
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
      .from(conversations)
      .where(eq(conversations.workspaceId, owner.workspaceId))
    expect(rows).toHaveLength(1)
  })

  it("starts one with no title and the model the request names", async () => {
    const owner = await signUp()

    const response = await write(
      "post",
      `/workspaces/${owner.ws}/conversations`,
      owner.cookie
    )
      .send({ model: "openai:gpt-6.2-sol" })
      .expect(201)

    expect(response.body.data).toMatchObject({
      title: null,
      model: "openai:gpt-6.2-sol",
    })
  })

  it("refuses a model that is not offered, a blank title, or a key it does not know, as 422", async () => {
    const owner = await signUp()

    for (const body of [
      { model: "openai:gpt-9" },
      { title: "   " },
      { title: "Extra", workspace_id: owner.ws },
    ]) {
      await write("post", `/workspaces/${owner.ws}/conversations`, owner.cookie)
        .send(body)
        .expect(422)
    }
  })
})

describe("listing conversations", () => {
  it("returns one keyset page, the most recently active first, as { data, next_cursor, has_more }", async () => {
    const owner = await signUp()
    const older = await created(owner, "Older")
    const newer = await created(owner, "Newer")

    const response = await read(
      `/workspaces/${owner.ws}/conversations`,
      owner.cookie
    ).expect(200)

    const page = cursorPageSchema(conversationSchema).parse(response.body)
    expect(page.data.map((item) => item.id)).toEqual([newer, older])
    expect(page.has_more).toBe(false)
    expect(page.next_cursor).toBeNull()

    // Activity moves a conversation up: a rename counts, as a message does.
    await write("patch", `/conversations/${older}`, owner.cookie)
      .send({ title: "Older, renamed" })
      .expect(200)
    const after = await read(
      `/workspaces/${owner.ws}/conversations`,
      owner.cookie
    ).expect(200)
    expect(after.body.data.map((item: { id: string }) => item.id)).toEqual([
      older,
      newer,
    ])
  })

  it("walks two at a time with no row twice", async () => {
    const owner = await signUp()
    const ids = [
      await created(owner, "One"),
      await created(owner, "Two"),
      await created(owner, "Three"),
    ]

    const first = cursorPageSchema(conversationSchema).parse(
      (
        await read(
          `/workspaces/${owner.ws}/conversations?limit=2`,
          owner.cookie
        ).expect(200)
      ).body
    )
    expect(first.has_more).toBe(true)
    const second = cursorPageSchema(conversationSchema).parse(
      (
        await read(
          `/workspaces/${owner.ws}/conversations?limit=2&cursor=${encodeURIComponent(first.next_cursor!)}`,
          owner.cookie
        ).expect(200)
      ).body
    )

    expect([...first.data, ...second.data].map((item) => item.id)).toEqual(
      [...ids].reverse()
    )
    expect(second.has_more).toBe(false)
  })
})

describe("changing and deleting a conversation", () => {
  it("renames it and changes its model with a merge-patch, and refuses a key it does not know", async () => {
    const owner = await signUp()
    const id = await created(owner, "Draft")

    const renamed = await write("patch", `/conversations/${id}`, owner.cookie)
      .send({ title: "  Final  " })
      .expect(200)
    expect(renamed.body.data).toMatchObject({
      id,
      title: "Final",
      model: DEFAULT_MODEL_BINDING,
    })
    const moved = await write("patch", `/conversations/${id}`, owner.cookie)
      .send({ model: "openai:gpt-6.2-sol" })
      .expect(200)
    expect(moved.body.data).toMatchObject({
      title: "Final",
      model: "openai:gpt-6.2-sol",
    })

    await write("patch", `/conversations/${id}`, owner.cookie)
      .send({ workspace_id: owner.ws })
      .expect(422)
  })

  it("deletes it for good, and keeps the audit event", async () => {
    const owner = await signUp()
    const id = await created(owner, "Short-lived")

    await write("delete", `/conversations/${id}`, owner.cookie).expect(204)

    await read(`/conversations/${id}`, owner.cookie).expect(404)
    const events = await entries(owner.workspaceId, "conversation.deleted")
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      payload: { conversation_id: uuidOf(id) },
    })
  })

  it("refuses to delete one while a reply is being written, then deletes its messages' text and keeps the reply's usage row", async () => {
    const owner = await signUp()
    const id = await created(owner, "With a reply")
    const sent = await write(
      "post",
      `/conversations/${id}/messages`,
      owner.cookie
    )
      .send({ content: "Which projects are active?" })
      .expect(201)
    const reply = sent.body.data.reply.id as string

    // No worker runs here, so the reply stays queued: in progress.
    const refused = await write(
      "delete",
      `/conversations/${id}`,
      owner.cookie
    ).expect(409)
    expect(refused.body.code).toBe("invalid_state_transition")
    await read(`/conversations/${id}`, owner.cookie).expect(200)

    await write("post", `/messages/${reply}/cancel`, owner.cookie).expect(200)
    // A stream event a delivery left behind on the settled reply: its row
    // outlives the conversation, so no cascade would take the event with it.
    await db.insert(messageChunks).values({
      workspaceId: owner.workspaceId,
      messageId: uuidOf(reply),
      seq: 1,
      kind: "text",
      payload: { delta: "Two are active." },
    })
    await write("delete", `/conversations/${id}`, owner.cookie).expect(204)
    expect(
      await db
        .select()
        .from(messageChunks)
        .where(eq(messageChunks.workspaceId, owner.workspaceId))
    ).toEqual([])

    // The Member's message is gone; the reply stays for the month's count,
    // with no text and no conversation, and reads as gone.
    const rows = await db
      .select()
      .from(messages)
      .where(eq(messages.workspaceId, owner.workspaceId))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      id: uuidOf(reply),
      role: "assistant",
      conversationId: null,
      parts: [],
      replyTo: null,
    })
    await read(`/messages/${reply}`, owner.cookie).expect(404)
    await read(`/messages/${reply}/stream`, owner.cookie).expect(404)
  })

  it("goes with its Workspace: conversations, messages, a reply in flight and its stream events", async () => {
    const owner = await signUp()
    // A second Workspace, so the account keeps one when this one goes.
    const made = await write("post", "/workspaces", owner.cookie)
      .send({ name: "Short-lived" })
      .expect(201)
    const ws = made.body.data.id as string
    const workspaceId = uuidOf(ws)
    const conversation = await write(
      "post",
      `/workspaces/${ws}/conversations`,
      owner.cookie
    )
      .send({ title: "Going" })
      .expect(201)
    const sent = await write(
      "post",
      `/conversations/${conversation.body.data.id as string}/messages`,
      owner.cookie
    )
      .send({ content: "Which projects are active?" })
      .expect(201)
    const reply = uuidOf(sent.body.data.reply.id as string)
    await db
      .update(messages)
      .set({ state: "streaming" })
      .where(eq(messages.id, reply))
    await db.insert(messageChunks).values({
      workspaceId,
      messageId: reply,
      seq: 1,
      kind: "text",
      payload: { delta: "Two are" },
    })

    await write("delete", `/workspaces/${ws}`, owner.cookie).expect(204)

    expect(
      await db
        .select()
        .from(conversations)
        .where(eq(conversations.workspaceId, workspaceId))
    ).toEqual([])
    expect(
      await db
        .select()
        .from(messages)
        .where(eq(messages.workspaceId, workspaceId))
    ).toEqual([])
    expect(
      await db
        .select()
        .from(messageChunks)
        .where(eq(messageChunks.workspaceId, workspaceId))
    ).toEqual([])
  })
})

describe("the role floors", () => {
  it("lets a viewer read and refuses every write with 403", async () => {
    const owner = await signUp()
    const viewer = await aMemberOf(owner, "viewer")
    const id = await created(owner, "Read-only to a viewer")

    await read(`/workspaces/${owner.ws}/conversations`, viewer.cookie).expect(
      200
    )
    await read(`/conversations/${id}`, viewer.cookie).expect(200)

    await create(viewer, "Not allowed").expect(403)
    await write("patch", `/conversations/${id}`, viewer.cookie)
      .send({ title: "Not allowed" })
      .expect(403)
    await write("delete", `/conversations/${id}`, viewer.cookie).expect(403)
  })

  it("lets a member create, rename and delete", async () => {
    const owner = await signUp()
    const member = await aMemberOf(owner, "member")

    const id = await created(member, "A member's")
    await write("patch", `/conversations/${id}`, member.cookie)
      .send({ title: "Renamed" })
      .expect(200)
    await write("delete", `/conversations/${id}`, member.cookie).expect(204)
  })
})

describe("tenant isolation", () => {
  it("answers another Workspace's row 404 on every route, and keeps it out of the list", async () => {
    const ada = await signUp("Ada Lovelace")
    const grace = await signUp("Grace Hopper")
    const id = await created(ada, "Ada's")

    await read(`/conversations/${id}`, grace.cookie).expect(404)
    await write("patch", `/conversations/${id}`, grace.cookie)
      .send({ title: "Taken" })
      .expect(404)
    await write("delete", `/conversations/${id}`, grace.cookie).expect(404)

    const hers = await read(
      `/workspaces/${grace.ws}/conversations`,
      grace.cookie
    ).expect(200)
    expect(hers.body.data).toEqual([])
    await read(`/workspaces/${ada.ws}/conversations`, grace.cookie).expect(404)
    await write("post", `/workspaces/${ada.ws}/conversations`, grace.cookie)
      .send({ title: "Planted" })
      .expect(404)

    // Ada's Workspace holds what she made, unchanged, and nothing else.
    const rows = await db
      .select()
      .from(conversations)
      .where(eq(conversations.workspaceId, ada.workspaceId))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: uuidOf(id), title: "Ada's" })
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

    await bearer("get", `/workspaces/${owner.ws}/conversations`).expect(403)
    await bearer("post", `/workspaces/${owner.ws}/conversations`)
      .send({ title: "By token" })
      .expect(403)
    await bearer("get", `/conversations/${id}`).expect(403)
    await bearer("patch", `/conversations/${id}`)
      .send({ title: "By token" })
      .expect(403)
    await bearer("delete", `/conversations/${id}`).expect(403)

    const rows = await db
      .select()
      .from(conversations)
      .where(eq(conversations.workspaceId, owner.workspaceId))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ title: "Kept" })
  })

  it("answers an unknown id 404 and a malformed or mis-prefixed one 422", async () => {
    const owner = await signUp()

    await read(
      `/conversations/${uuidToId(randomUUID(), "conv")}`,
      owner.cookie
    ).expect(404)
    await read("/conversations/not-an-id", owner.cookie).expect(422)
    await read(`/conversations/${owner.ws}`, owner.cookie).expect(422)
  })
})
