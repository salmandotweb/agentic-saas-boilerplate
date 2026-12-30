import { randomUUID } from "node:crypto"

import { getQueueToken } from "@nestjs/bullmq"
import type { INestApplication } from "@nestjs/common"
import { Logger } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"
import {
  BROWSER_MARKER_HEADER,
  BROWSER_MARKER_VALUE,
  IDEMPOTENCY_KEY_HEADER,
  REQUEST_ID_HEADER,
} from "@acme/shared/constants/app"
import { DEFAULT_MODEL_BINDING } from "@acme/shared/constants/models"
import {
  CHAT_MESSAGE_MAX_LENGTH,
  chatStreamDataSchemas,
  cursorPageSchema,
  envelopeSchema,
  type Message,
  messageSchema,
  messageText,
  sentMessageSchema,
  sessionEnvelopeSchema,
} from "@acme/shared/schemas"
import { newId, uuidToId } from "@acme/shared/types/ids"
import { isPlanLimitProblem } from "@acme/shared/types/problem"
import {
  type ConnectionOptions,
  createPostgresBackend,
  type PostgresPoolConfig,
  setDefaultBackendFactory,
  Worker,
} from "bullmq"
import { and, eq, sql } from "drizzle-orm"
import request from "supertest"
import type { MockInstance } from "vitest"

import { AppModule } from "../src/app.module.js"
import { configureApp } from "../src/app.setup.js"
import { API_BASE_PATH } from "../src/common/api.constants.js"
import { ProblemDetailsFilter } from "../src/common/problems/problem-details.filter.js"
import { TenantScopes } from "../src/common/tenant/tenant-scopes.js"
import { tenantDb } from "../src/common/tenant/tenant.storage.js"
import type { Env } from "../src/config/env.js"
import type { Database } from "../src/database/database.types.js"
import type { MemberRole } from "../src/database/schema/enums.js"
import {
  conversations,
  idempotencyKeys,
  members,
  messageChunks,
  messages,
} from "../src/database/schema/index.js"
import type {
  AiProvider,
  ProviderRequest,
} from "../src/modules/ai/core/providers/ai-provider.js"
import { AiProviderRegistry } from "../src/modules/ai/core/providers/ai-provider-registry.js"
import {
  StubProvider,
  type StubTurn,
} from "../src/modules/ai/core/providers/stub.js"
import { ProviderAvailability } from "../src/modules/ai/provider-availability.js"
import { ChatProcessor } from "../src/modules/chat/chat.processor.js"
import { REPLY_FAILURES } from "../src/modules/chat/core/reply-outcome.js"
import { MessageChunksRepository } from "../src/modules/chat/message-chunks.repository.js"
import { MessagesRepository } from "../src/modules/chat/messages.repository.js"
import type { ChatQueue } from "../src/modules/chat/messages.service.js"
import { REPLY_JOB } from "../src/modules/chat/reply.job.js"
import { ListProjectsTool } from "../src/modules/chat/tools/list-projects.tool.js"
import { ChatToolRegistry } from "../src/modules/chat/tools/tool-registry.js"
import { ProjectsRepository } from "../src/modules/projects/projects.repository.js"
import { WorkspacesRepository } from "../src/modules/workspaces/workspaces.repository.js"
import { queueConfig } from "../src/queue/queue.config.js"
import { QUEUES } from "../src/queue/queue.constants.js"
import {
  aProjectIn,
  aServiceTokenIn,
  onPlan,
  uuidOf,
  verifyEmail,
} from "./builders.js"
import { fixtureDatabase } from "./setup/fixture-database.js"
import { listening } from "./setup/listening.js"

/**
 * Chat messages (scope 11, ADR-014) over HTTP against the real PostgreSQL: a
 * Member sends a message, the API answers `201` with it and its `queued`
 * reply and queues the `reply` job once both rows commit; a reply's stream
 * replays what was written and carries on from a position; a reply is
 * stopped, and a failed or stopped one tried again; a model this deployment
 * cannot run is `409 provider_unavailable`, and Free's monthly allowance
 * `403 plan_limit_reached`; a viewer reads and sends nothing; another
 * Workspace's conversation or message is `404` on every route, and row-level
 * security hides its rows from a scope that forgets its own predicate.
 *
 * Last, the worker's path whole: the job read back off the `chat` queue by a
 * real BullMQ worker running `ChatProcessor`, its model the `StubProvider`
 * on a script — the stream as it is written, the tool loop reading the
 * Workspace's Projects under the asking Member's permissions, a stop, a
 * failure and a retry — settled in the database.
 *
 * Run it with `pnpm --filter api test:e2e` after `pnpm db:up`
 * (its global setup migrates a database per worker).
 */

const PASSWORD = "correct horse battery staple"
const Sent = envelopeSchema(sentMessageSchema)
const OneMessage = envelopeSchema(messageSchema)
const Transcript = cursorPageSchema(messageSchema)

let app: INestApplication
let db: Database
let origin: string
let baseUrl: string
let queued: MockInstance<ChatQueue["add"]>

beforeAll(async () => {
  const fixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()

  app = configureApp(fixture.createNestApplication({ logger: false }))
  app.useGlobalFilters(new ProblemDetailsFilter())
  // A stream is read while other requests are made, so the app listens.
  await listening(app)
  baseUrl = await app.getUrl()

  db = fixtureDatabase()
  const config = app.get<ConfigService<Env, true>>(ConfigService)
  origin = config.get("CORS_ORIGIN", { infer: true }).split(",")[0]!.trim()
  // Observed, not replaced: the job still reaches the queue's tables.
  queued = vi.spyOn(app.get<ChatQueue>(getQueueToken(QUEUES.CHAT)), "add")
})

afterAll(async () => {
  await app?.close()
})

beforeEach(() => {
  queued.mockClear()
})

function write(path: string, cookie: string): request.Test {
  return request(app.getHttpServer())
    .post(`${API_BASE_PATH}${path}`)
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
  const userId = uuidOf(response.body.data.user.id as string)
  await verifyEmail(db, userId)
  const cookie = (response.headers["set-cookie"] as unknown as string[])
    .find((line) => line.startsWith("acme_session="))!
    .split(";")[0]!
  const envelope = sessionEnvelopeSchema.parse(
    (await read("/auth/me", cookie).expect(200)).body.data
  )
  const ws = envelope.workspaces[0]!.id
  return { cookie, userId, workspaceId: uuidOf(ws), ws }
}

/** Another account, a Member of `owner`'s Workspace at `role`, acting in it. */
async function aMemberOf(owner: Account, role: MemberRole): Promise<Account> {
  const member = await signUp("Sam Okoro")
  await db
    .insert(members)
    .values({ workspaceId: owner.workspaceId, userId: member.userId, role })
  return { ...member, workspaceId: owner.workspaceId, ws: owner.ws }
}

/** A conversation made over HTTP: its `conv_` id. */
async function aConversation(
  account: Account,
  body: Record<string, unknown> = {}
): Promise<string> {
  const created = await write(
    `/workspaces/${account.ws}/conversations`,
    account.cookie
  )
    .send(body)
    .expect(201)
  return created.body.data.id as string
}

function send(
  account: Account,
  conversation: string,
  content = "Which projects are active?"
): request.Test {
  return write(`/conversations/${conversation}/messages`, account.cookie).send({
    content,
  })
}

/** A message sent over HTTP, and its `queued` reply. */
async function sent(
  account: Account,
  conversation: string,
  content?: string
): Promise<{ message: Message; reply: Message }> {
  const response = await send(account, conversation, content).expect(201)
  return Sent.parse(response.body).data
}

function stop(account: Account, reply: string): request.Test {
  return write(`/messages/${reply}/cancel`, account.cookie).send({})
}

function retry(account: Account, reply: string): request.Test {
  return write(`/messages/${reply}/retry`, account.cookie).send({})
}

async function transcript(
  account: Account,
  conversation: string
): Promise<Message[]> {
  const response = await read(
    `/conversations/${conversation}/messages`,
    account.cookie
  ).expect(200)
  return Transcript.parse(response.body).data
}

async function theMessage(account: Account, id: string): Promise<Message> {
  const response = await read(`/messages/${id}`, account.cookie).expect(200)
  return OneMessage.parse(response.body).data
}

function messageRows(workspaceId: string) {
  return db.select().from(messages).where(eq(messages.workspaceId, workspaceId))
}

function chunkRows(workspaceId: string) {
  return db
    .select()
    .from(messageChunks)
    .where(eq(messageChunks.workspaceId, workspaceId))
}

/**
 * `count` replies the Workspace has already used this month (or at
 * `createdAt`): the rows the allowance counts, as a deleted conversation
 * leaves them — settled, with no conversation.
 */
async function usedReplies(
  workspaceId: string,
  count: number,
  createdAt?: Date
): Promise<void> {
  await db.insert(messages).values(
    Array.from({ length: count }, () => ({
      workspaceId,
      role: "assistant" as const,
      state: "completed" as const,
      model: DEFAULT_MODEL_BINDING,
      inputTokens: 1,
      outputTokens: 1,
      completedAt: createdAt ?? new Date(),
      ...(createdAt ? { createdAt } : {}),
    }))
  )
}

/**
 * Puts a `queued` reply where a worker that claimed it and wrote `events`
 * would have left it: `streaming`, with its stream's events stored.
 */
async function beingWritten(
  workspaceId: string,
  reply: string,
  events: {
    kind: "text" | "tool_call" | "tool_result" | "reset"
    payload: object
  }[]
): Promise<void> {
  await db
    .update(messages)
    .set({ state: "streaming" })
    .where(eq(messages.id, uuidOf(reply)))
  if (events.length === 0) return
  await db.insert(messageChunks).values(
    events.map((event, index) => ({
      workspaceId,
      messageId: uuidOf(reply),
      seq: index + 1,
      kind: event.kind,
      payload: event.payload as Record<string, unknown>,
    }))
  )
}

/**
 * Leaves a reply's stop unanswered for a minute — past
 * `chatConfig.stopGraceMs`, as when the worker writing it is gone.
 */
async function stopUnanswered(reply: string): Promise<void> {
  await db
    .update(messages)
    .set({ cancelRequestedAt: sql`now() - interval '1 minute'` })
    .where(eq(messages.id, uuidOf(reply)))
}

/** Settles a reply as its worker would: the message written, its events gone. */
async function settledAs(reply: string, text: string): Promise<void> {
  await db
    .update(messages)
    .set({
      state: "completed",
      parts: [{ type: "text", text }],
      inputTokens: 3,
      outputTokens: 5,
      completedAt: new Date(),
    })
    .where(eq(messages.id, uuidOf(reply)))
  await db
    .delete(messageChunks)
    .where(eq(messageChunks.messageId, uuidOf(reply)))
}

interface Frame {
  event: string
  /** The event's position; null on `done`. */
  id: number | null
  data: unknown
}

/**
 * A reply's stream, opened on a socket of its own and read an event at a
 * time, so a test can act between two events as a page does.
 */
async function openStream(account: Account, message: string, after?: number) {
  const abort = new AbortController()
  const response = await fetch(
    `${baseUrl}${API_BASE_PATH}/messages/${message}/stream${
      after === undefined ? "" : `?after=${after}`
    }`,
    { headers: { cookie: account.cookie }, signal: abort.signal }
  )
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffered = ""
  let ended = false

  /** The next event; null once the server has ended the stream. */
  async function next(): Promise<Frame | null> {
    for (;;) {
      const end = buffered.indexOf("\n\n")
      if (end >= 0) {
        const block = buffered.slice(0, end)
        buffered = buffered.slice(end + 2)
        const lines = block.split("\n")
        // A comment keeps the connection open and says nothing.
        if (lines.every((line) => line.startsWith(":"))) continue
        const field = (name: string) =>
          lines
            .find((line) => line.startsWith(`${name}: `))
            ?.slice(name.length + 2)
        const id = field("id")
        return {
          event: field("event") ?? "message",
          id: id === undefined ? null : Number(id),
          data: JSON.parse(field("data") ?? "null"),
        }
      }
      if (ended) return null
      const chunk = await reader.read()
      if (chunk.done) ended = true
      else buffered += decoder.decode(chunk.value, { stream: true })
    }
  }

  /** Every event from here to the stream's end. */
  async function rest(): Promise<Frame[]> {
    const frames: Frame[] = []
    for (let frame = await next(); frame; frame = await next()) {
      frames.push(frame)
    }
    return frames
  }

  return { response, next, rest, close: () => abort.abort() }
}

/** The settled message a stream's `done` carries. */
function doneOf(frame: Frame | undefined): Message {
  expect(frame?.event).toBe("done")
  expect(frame?.id).toBeNull()
  return chatStreamDataSchemas.done.parse(frame!.data).message
}

describe("sending a message", () => {
  it("answers 201 with the message and its queued reply, titles the conversation, and queues the reply once both have committed", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)

    const response = await send(
      owner,
      conversation,
      "  Which projects are active?\nAnd which were archived?  "
    ).expect(201)

    const { message, reply } = Sent.parse(response.body).data
    expect(message).toMatchObject({
      workspace_id: owner.ws,
      conversation_id: conversation,
      role: "user",
      state: "completed",
      parts: [
        {
          type: "text",
          text: "Which projects are active?\nAnd which were archived?",
        },
      ],
      model: null,
      failure: null,
      reply_to: null,
      created_by: uuidToId(owner.userId, "usr"),
    })
    expect(message.completed_at).not.toBeNull()
    expect(reply).toMatchObject({
      workspace_id: owner.ws,
      conversation_id: conversation,
      role: "assistant",
      state: "queued",
      parts: [],
      model: DEFAULT_MODEL_BINDING,
      failure: null,
      input_tokens: null,
      output_tokens: null,
      reply_to: message.id,
      // The Member the reply answers: its tools run as them.
      created_by: uuidToId(owner.userId, "usr"),
      completed_at: null,
    })

    expect(queued).toHaveBeenCalledTimes(1)
    expect(queued).toHaveBeenCalledWith(
      REPLY_JOB,
      {
        workspaceId: owner.workspaceId,
        messageId: uuidOf(reply.id),
        requestId: response.headers[REQUEST_ID_HEADER.toLowerCase()],
      },
      {
        ...queueConfig.jobOptions[QUEUES.CHAT],
        jobId: `reply/${uuidOf(reply.id)}`,
      }
    )

    // Its first line names a conversation that had no title.
    const titled = await read(
      `/conversations/${conversation}`,
      owner.cookie
    ).expect(200)
    expect(titled.body.data.title).toBe("Which projects are active?")
    expect(await transcript(owner, conversation)).toEqual([message, reply])
  })

  it("keeps a title the conversation already has", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner, { title: "Roadmap" })

    await sent(owner, conversation)

    const kept = await read(
      `/conversations/${conversation}`,
      owner.cookie
    ).expect(200)
    expect(kept.body.data.title).toBe("Roadmap")
  })

  it("refuses another message while a reply is still being written, as 409", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    await sent(owner, conversation)

    const refused = await send(
      owner,
      conversation,
      "And another thing."
    ).expect(409)

    expect(refused.body).toMatchObject({
      code: "invalid_state_transition",
      detail:
        "A reply is still being written. Stop it or wait, then send another message.",
    })
    expect(await messageRows(owner.workspaceId)).toHaveLength(2)
    expect(queued).toHaveBeenCalledTimes(1)
  })

  it("refuses a blank message, one too long, or a key it does not know, as 422", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)

    for (const body of [
      {},
      { content: "   " },
      { content: "x".repeat(CHAT_MESSAGE_MAX_LENGTH + 1) },
      { content: "Hi", model: "openai:gpt-6.2-sol" },
    ]) {
      const refused = await write(
        `/conversations/${conversation}/messages`,
        owner.cookie
      )
        .send(body)
        .expect(422)
      expect(refused.body.code).toBe("validation_failed")
    }
    expect(await messageRows(owner.workspaceId)).toEqual([])
    expect(queued).not.toHaveBeenCalled()
  })

  it("answers a replayed Idempotency-Key with the first message and reply, and a reused one with another body 409", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    const key = randomUUID()

    const first = await send(owner, conversation, "Once.")
      .set(IDEMPOTENCY_KEY_HEADER, key)
      .expect(201)
    // The reply is still queued, so only the stored answer can be a 201.
    const replay = await send(owner, conversation, "Once.")
      .set(IDEMPOTENCY_KEY_HEADER, key)
      .expect(201)
    expect(replay.body).toEqual(first.body)

    const mismatch = await send(owner, conversation, "Twice.")
      .set(IDEMPOTENCY_KEY_HEADER, key)
      .expect(409)
    expect(mismatch.body.code).toBe("idempotency_mismatch")
    expect(await messageRows(owner.workspaceId)).toHaveLength(2)
    expect(queued).toHaveBeenCalledTimes(1)
  })
})

describe("deleting a conversation that was written to with Idempotency-Keys", () => {
  it("forgets the stored answers that hold its messages, keeps every other one, and runs a forgotten key again", async () => {
    const owner = await signUp()
    const secret = "A sentence that must not outlive its conversation."
    const storedAnswers = () =>
      db
        .select()
        .from(idempotencyKeys)
        .where(eq(idempotencyKeys.workspaceId, owner.workspaceId))
    const keys = {
      create: randomUUID(),
      send: randomUUID(),
      retry: randomUUID(),
      otherSend: randomUUID(),
    }

    // The conversation that goes: created, written to and retried, each
    // under a key, so each left a stored answer.
    const conversation = (
      await write(`/workspaces/${owner.ws}/conversations`, owner.cookie)
        .set(IDEMPOTENCY_KEY_HEADER, keys.create)
        .send({ title: "Going" })
        .expect(201)
    ).body.data.id as string
    const first = Sent.parse(
      (
        await send(owner, conversation, secret)
          .set(IDEMPOTENCY_KEY_HEADER, keys.send)
          .expect(201)
      ).body
    ).data
    await stop(owner, first.reply.id).expect(200)
    const again = OneMessage.parse(
      (
        await retry(owner, first.reply.id)
          .set(IDEMPOTENCY_KEY_HEADER, keys.retry)
          .expect(201)
      ).body
    ).data
    await stop(owner, again.id).expect(200)
    // The one that stays. Its message is the other conversation's id and
    // nothing else: text that names it is not an answer about it.
    const staying = await aConversation(owner)
    const kept = await send(owner, staying, conversation)
      .set(IDEMPOTENCY_KEY_HEADER, keys.otherSend)
      .expect(201)

    // One of them has run out: no longer replayed, and still a row, because
    // nothing prunes it.
    await db
      .update(idempotencyKeys)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(idempotencyKeys.key, keys.retry))

    const before = await storedAnswers()
    expect(before.map((row) => row.key).sort()).toEqual(
      Object.values(keys).sort()
    )
    // The copy this is about: the message's text, in the send's stored answer.
    expect(
      JSON.stringify(before.find((row) => row.key === keys.send)!.responseBody)
    ).toContain(secret)

    await request(app.getHttpServer())
      .delete(`${API_BASE_PATH}/conversations/${conversation}`)
      .set("Origin", origin)
      .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
      .set("Cookie", owner.cookie)
      .expect(204)

    const after = await storedAnswers()
    expect(after.map((row) => row.key)).toEqual([keys.otherSend])
    expect(JSON.stringify(after)).not.toContain(secret)
    // Nowhere else either: the Member's message is gone, the replies are
    // stripped to their usage.
    expect(JSON.stringify(await messageRows(owner.workspaceId))).not.toContain(
      secret
    )

    // The other conversation's key still replays its first answer.
    const replay = await send(owner, staying, conversation)
      .set(IDEMPOTENCY_KEY_HEADER, keys.otherSend)
      .expect(201)
    expect(replay.body).toEqual(kept.body)
    // A forgotten key is a new one: the request runs, and finds nothing.
    await send(owner, conversation, secret)
      .set(IDEMPOTENCY_KEY_HEADER, keys.send)
      .expect(404)
    await retry(owner, first.reply.id)
      .set(IDEMPOTENCY_KEY_HEADER, keys.retry)
      .expect(404)
    expect(await storedAnswers()).toHaveLength(1)
  })

  it("is not stopped by a stored answer PostgreSQL cannot read as jsonb, and still forgets one that names the conversation", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    // `json` holds a NUL escape; `jsonb` refuses it. Two answers of other
    // routes, as a response that echoed such a string would leave them.
    const answer = (key: string, responseBody: unknown) => ({
      workspaceId: owner.workspaceId,
      key,
      requestHash: "0".repeat(64),
      responseStatus: 201,
      responseBody,
      expiresAt: new Date(Date.now() + 60 * 60_000),
    })
    await db.insert(idempotencyKeys).values([
      answer("unrelated", { data: { id: "proj_x", name: "nul \u0000 here" } }),
      answer("about-it", {
        data: { conversation_id: conversation, note: "nul \u0000 here" },
      }),
    ])

    await request(app.getHttpServer())
      .delete(`${API_BASE_PATH}/conversations/${conversation}`)
      .set("Origin", origin)
      .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
      .set("Cookie", owner.cookie)
      .expect(204)

    expect(
      (
        await db
          .select()
          .from(idempotencyKeys)
          .where(eq(idempotencyKeys.workspaceId, owner.workspaceId))
      ).map((row) => row.key)
    ).toEqual(["unrelated"])
  })

  it("leaves another workspace's stored answers alone", async () => {
    const owner = await signUp()
    const other = await signUp("Grace Hopper")
    const conversation = await aConversation(owner)
    const theirs = await aConversation(other)
    const theirKey = randomUUID()
    await send(other, theirs, "Ours to keep.")
      .set(IDEMPOTENCY_KEY_HEADER, theirKey)
      .expect(201)

    await request(app.getHttpServer())
      .delete(`${API_BASE_PATH}/conversations/${conversation}`)
      .set("Origin", origin)
      .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
      .set("Cookie", owner.cookie)
      .expect(204)

    expect(
      (
        await db
          .select()
          .from(idempotencyKeys)
          .where(eq(idempotencyKeys.workspaceId, other.workspaceId))
      ).map((row) => row.key)
    ).toEqual([theirKey])
  })
})

describe("reading a conversation's messages", () => {
  it("lists them oldest first, a page at a time, and reads one by its id alone", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    const first = await sent(owner, conversation, "First question.")
    await settledAs(first.reply.id, "First answer.")
    const second = await sent(owner, conversation, "Second question.")

    const page = Transcript.parse(
      (
        await read(
          `/conversations/${conversation}/messages?limit=3`,
          owner.cookie
        ).expect(200)
      ).body
    )
    expect(page.data.map((message) => message.id)).toEqual([
      first.message.id,
      first.reply.id,
      second.message.id,
    ])
    expect(page.has_more).toBe(true)
    const rest = Transcript.parse(
      (
        await read(
          `/conversations/${conversation}/messages?limit=3&cursor=${encodeURIComponent(page.next_cursor!)}`,
          owner.cookie
        ).expect(200)
      ).body
    )
    expect(rest.data.map((message) => message.id)).toEqual([second.reply.id])
    expect(rest.has_more).toBe(false)

    expect(await theMessage(owner, first.reply.id)).toMatchObject({
      id: first.reply.id,
      state: "completed",
      parts: [{ type: "text", text: "First answer." }],
      input_tokens: 3,
      output_tokens: 5,
    })
  })

  it("answers an unknown message 404 and a malformed or mis-prefixed id 422", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)

    await read(`/messages/${newId("msg")}`, owner.cookie).expect(404)
    await read(`/messages/${newId("msg")}/stream`, owner.cookie).expect(404)
    await stop(owner, newId("msg")).expect(404)
    await retry(owner, newId("msg")).expect(404)
    await read(`/conversations/${newId("conv")}/messages`, owner.cookie).expect(
      404
    )
    await send(owner, newId("conv")).expect(404)
    for (const id of [randomUUID(), conversation]) {
      const malformed = await read(`/messages/${id}`, owner.cookie).expect(422)
      expect(malformed.body.errors[0]).toMatchObject({ path: "messageId" })
      await read(`/messages/${id}/stream`, owner.cookie).expect(422)
    }
  })
})

describe("stopping a reply", () => {
  it("cancels a queued reply at once, and answers a second stop with the same reply", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    const { reply } = await sent(owner, conversation)

    const stopped = OneMessage.parse(
      (await stop(owner, reply.id).expect(200)).body
    ).data

    expect(stopped).toMatchObject({
      id: reply.id,
      state: "cancelled",
      parts: [],
      failure: null,
    })
    expect(stopped.completed_at).not.toBeNull()
    const again = await stop(owner, reply.id).expect(200)
    expect(again.body.data).toEqual(stopped)
    // The conversation is free again.
    await send(owner, conversation, "Never mind; another question.").expect(201)
  })

  it("marks a reply a worker is writing, and leaves the worker to settle it", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    const { reply } = await sent(owner, conversation)
    await beingWritten(owner.workspaceId, reply.id, [
      { kind: "text", payload: { delta: "Looking" } },
    ])

    const asked = await stop(owner, reply.id).expect(200)

    expect(asked.body.data).toMatchObject({ id: reply.id, state: "streaming" })
    const [row] = await db
      .select()
      .from(messages)
      .where(eq(messages.id, uuidOf(reply.id)))
    expect(row!.cancelRequestedAt).not.toBeNull()
    expect(row!.state).toBe("streaming")
  })

  it("settles a reply whose stop no worker answered: cancelled with what its stream held, and its conversation takes the next message", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    const { reply } = await sent(owner, conversation)
    await beingWritten(owner.workspaceId, reply.id, [
      { kind: "text", payload: { delta: "Two are " } },
      { kind: "text", payload: { delta: "active." } },
      {
        kind: "tool_call",
        payload: {
          id: "call-1",
          name: "list_projects",
          title: "Looked up projects",
          input: {},
        },
      },
    ])

    // Inside the grace a worker may still answer: a second stop changes nothing.
    await stop(owner, reply.id).expect(200)
    const again = await stop(owner, reply.id).expect(200)
    expect(again.body.data.state).toBe("streaming")
    await send(owner, conversation, "Still there?").expect(409)

    await stopUnanswered(reply.id)
    const stopped = await stop(owner, reply.id).expect(200)

    const settled = OneMessage.parse(stopped.body).data
    expect(settled).toMatchObject({
      id: reply.id,
      state: "cancelled",
      failure: null,
      parts: [
        { type: "text", text: "Two are active." },
        { type: "tool_call", id: "call-1", state: "failed" },
      ],
    })
    expect(settled.completed_at).not.toBeNull()
    expect(await chunkRows(owner.workspaceId)).toEqual([])
    expect(await theMessage(owner, reply.id)).toEqual(settled)
    // The conversation is no longer waiting for a reply nobody will write.
    await send(owner, conversation, "And the archived ones?").expect(201)
  })

  it("refuses to stop a member's own message, as 409", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    const { message } = await sent(owner, conversation)

    const refused = await stop(owner, message.id).expect(409)

    expect(refused.body).toMatchObject({
      code: "invalid_state_transition",
      detail: "Only a reply can be stopped or tried again.",
    })
  })
})

describe("trying a reply again", () => {
  it("replaces a stopped reply with a new queued one to the same message, and queues it", async () => {
    const owner = await signUp()
    const member = await aMemberOf(owner, "member")
    const conversation = await aConversation(owner)
    const { message, reply } = await sent(owner, conversation)
    await stop(owner, reply.id).expect(200)
    queued.mockClear()

    const response = await retry(member, reply.id).expect(201)

    const next = OneMessage.parse(response.body).data
    expect(next.id).not.toBe(reply.id)
    expect(next).toMatchObject({
      conversation_id: conversation,
      role: "assistant",
      state: "queued",
      reply_to: message.id,
      // The Member who asked again: its tools run as them.
      created_by: uuidToId(member.userId, "usr"),
    })
    expect(queued).toHaveBeenCalledTimes(1)
    expect(queued.mock.calls[0]![1]).toMatchObject({
      messageId: uuidOf(next.id),
    })
    // The reply it replaced has left the transcript, and still reads by id.
    expect(
      (await transcript(owner, conversation)).map((item) => item.id)
    ).toEqual([message.id, next.id])
    expect(await theMessage(owner, reply.id)).toMatchObject({
      state: "cancelled",
    })
  })

  it("refuses a reply that finished, one that is not the last, one still being written, and a member's message, as 409", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    const first = await sent(owner, conversation, "First question.")

    // Still queued.
    const writing = await retry(owner, first.reply.id).expect(409)
    expect(writing.body.code).toBe("invalid_state_transition")

    await stop(owner, first.reply.id).expect(200)
    const second = await sent(owner, conversation, "Second question.")
    await settledAs(second.reply.id, "An answer.")

    // Stopped, but no longer the last message.
    const earlier = await retry(owner, first.reply.id).expect(409)
    expect(earlier.body).toMatchObject({
      code: "invalid_state_transition",
      detail:
        "Only the conversation's last reply can be tried again, and only once it has failed or been stopped.",
    })
    // The last message, but it finished.
    await retry(owner, second.reply.id).expect(409)
    const notAReply = await retry(owner, second.message.id).expect(409)
    expect(notAReply.body.detail).toBe(
      "Only a reply can be stopped or tried again."
    )
    expect(await messageRows(owner.workspaceId)).toHaveLength(4)
  })

  it("answers a replayed Idempotency-Key with the first new reply, and starts no second", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    const { reply } = await sent(owner, conversation)
    await stop(owner, reply.id).expect(200)
    const key = randomUUID()

    const first = await retry(owner, reply.id)
      .set(IDEMPOTENCY_KEY_HEADER, key)
      .expect(201)
    const replay = await retry(owner, reply.id)
      .set(IDEMPOTENCY_KEY_HEADER, key)
      .expect(201)

    expect(replay.body).toEqual(first.body)
    expect(await messageRows(owner.workspaceId)).toHaveLength(3)
    const mismatch = await write(`/messages/${reply.id}/retry`, owner.cookie)
      .set(IDEMPOTENCY_KEY_HEADER, key)
      .send({ again: true })
      .expect(409)
    expect(mismatch.body.code).toBe("idempotency_mismatch")
  })
})

describe("a reply's stream", () => {
  it("answers a settled message with one done event that carries it", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    const { reply } = await sent(owner, conversation)
    await settledAs(reply.id, "All done.")

    const stream = await openStream(owner, reply.id)

    expect(stream.response.status).toBe(200)
    expect(stream.response.headers.get("content-type")).toBe(
      "text/event-stream; charset=utf-8"
    )
    expect(stream.response.headers.get("cache-control")).toBe(
      "no-cache, no-transform"
    )
    const frames = await stream.rest()
    expect(frames).toHaveLength(1)
    expect(doneOf(frames[0])).toEqual(await theMessage(owner, reply.id))
  })

  it("ends with done for a reply whose stop went unanswered: the read that finds it settles it, for a viewer too", async () => {
    const owner = await signUp()
    const viewer = await aMemberOf(owner, "viewer")
    const conversation = await aConversation(owner)
    const { reply } = await sent(owner, conversation)
    await beingWritten(owner.workspaceId, reply.id, [
      { kind: "text", payload: { delta: "Half an answer" } },
    ])
    await stop(owner, reply.id).expect(200)
    await stopUnanswered(reply.id)

    const frames = await (await openStream(viewer, reply.id)).rest()

    expect(frames).toHaveLength(1)
    expect(doneOf(frames[0])).toMatchObject({
      id: reply.id,
      state: "cancelled",
      parts: [{ type: "text", text: "Half an answer" }],
    })
    expect(await chunkRows(owner.workspaceId)).toEqual([])
    expect(doneOf(frames[0])).toEqual(await theMessage(owner, reply.id))
  })

  it("replays what was written so far, in order, then ends with done once the reply settles", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    const { reply } = await sent(owner, conversation)
    const call = {
      id: "call-1",
      name: "list_projects",
      title: "Looked up projects",
      input: { state: "active" },
    }
    await beingWritten(owner.workspaceId, reply.id, [
      { kind: "text", payload: { delta: "Let me look." } },
      { kind: "tool_call", payload: call },
      {
        kind: "tool_result",
        payload: {
          id: "call-1",
          state: "succeeded",
          summary: "Found 2 projects",
        },
      },
    ])

    const stream = await openStream(owner, reply.id)

    expect(await stream.next()).toEqual({
      event: "text",
      id: 1,
      data: { delta: "Let me look." },
    })
    expect(await stream.next()).toEqual({
      event: "tool_call",
      id: 2,
      data: call,
    })
    expect(await stream.next()).toEqual({
      event: "tool_result",
      id: 3,
      data: { id: "call-1", state: "succeeded", summary: "Found 2 projects" },
    })

    // The worker writes on, and a reader that is already open is sent it.
    await db.insert(messageChunks).values({
      workspaceId: owner.workspaceId,
      messageId: uuidOf(reply.id),
      seq: 4,
      kind: "text",
      payload: { delta: " Two are active." },
    })
    expect(await stream.next()).toEqual({
      event: "text",
      id: 4,
      data: { delta: " Two are active." },
    })

    await settledAs(reply.id, "Let me look. Two are active.")
    const done = doneOf((await stream.next()) ?? undefined)
    expect(done).toMatchObject({
      id: reply.id,
      state: "completed",
      parts: [{ type: "text", text: "Let me look. Two are active." }],
    })
    // `done` is the last event: the server ends the stream after it.
    expect(await stream.next()).toBeNull()
  })

  it("carries on from the position a reader names, as after a dropped connection", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    const { reply } = await sent(owner, conversation)
    await beingWritten(owner.workspaceId, reply.id, [
      { kind: "text", payload: { delta: "One." } },
      { kind: "text", payload: { delta: " Two." } },
      { kind: "text", payload: { delta: " Three." } },
    ])

    const first = await openStream(owner, reply.id)
    expect((await first.next())?.id).toBe(1)
    expect((await first.next())?.id).toBe(2)
    // The connection drops with two events read.
    first.close()

    const resumed = await openStream(owner, reply.id, 2)
    expect(await resumed.next()).toEqual({
      event: "text",
      id: 3,
      data: { delta: " Three." },
    })
    await settledAs(reply.id, "One. Two. Three.")
    expect(doneOf((await resumed.next()) ?? undefined).state).toBe("completed")
  })

  it("ends a stream whose reader has left the workspace, without what was written after they left", async () => {
    const owner = await signUp()
    const viewer = await aMemberOf(owner, "viewer")
    const conversation = await aConversation(owner)
    const { reply } = await sent(owner, conversation)
    await beingWritten(owner.workspaceId, reply.id, [
      { kind: "text", payload: { delta: "The first half." } },
    ])

    // Two readers on the same reply: the one who stays shows that what
    // follows was there to be read.
    const staying = await openStream(owner, reply.id)
    const leaving = await openStream(viewer, reply.id)
    expect(leaving.response.status).toBe(200)
    expect((await staying.next())?.id).toBe(1)
    expect(await leaving.next()).toEqual({
      event: "text",
      id: 1,
      data: { delta: "The first half." },
    })

    // The viewer is removed while their stream is open, and the worker then
    // writes on. Removed first: every read re-checks the reader, so no read
    // after this may relay anything.
    await db
      .delete(members)
      .where(
        and(
          eq(members.workspaceId, owner.workspaceId),
          eq(members.userId, viewer.userId)
        )
      )
    await db.insert(messageChunks).values({
      workspaceId: owner.workspaceId,
      messageId: uuidOf(reply.id),
      seq: 2,
      kind: "text",
      payload: { delta: " The half they must not see." },
    })

    expect(await staying.next()).toEqual({
      event: "text",
      id: 2,
      data: { delta: " The half they must not see." },
    })
    // Their stream ends at their next read: no second event, and no `done`
    // with the reply in it.
    expect(await leaving.next()).toBeNull()

    // Settled, the reply is still not theirs to read: opening the stream
    // again is the refusal itself, and so is the message.
    await settledAs(reply.id, "The first half. The half they must not see.")
    expect(doneOf((await staying.next()) ?? undefined).state).toBe("completed")
    const reopened = await openStream(viewer, reply.id, 1)
    expect(reopened.response.status).toBe(404)
    expect(reopened.response.headers.get("content-type")).toContain(
      "application/problem+json"
    )
    reopened.close()
    await read(`/messages/${reply.id}`, viewer.cookie).expect(404)
  })

  it("refuses a position that is not a whole number, or a query it does not know, as 422", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    const { reply } = await sent(owner, conversation)

    for (const query of ["after=-1", "after=soon", "after=1.5", "from=2"]) {
      const refused = await read(
        `/messages/${reply.id}/stream?${query}`,
        owner.cookie
      ).expect(422)
      expect(refused.body.code).toBe("validation_failed")
    }
  })
})

describe("who may chat", () => {
  it("lets a viewer read the messages and a reply's stream, and refuses them a message, a stop and a retry", async () => {
    const owner = await signUp()
    const viewer = await aMemberOf(owner, "viewer")
    const conversation = await aConversation(owner)
    const { reply } = await sent(owner, conversation)
    queued.mockClear()

    expect(await transcript(viewer, conversation)).toHaveLength(2)
    expect(await theMessage(viewer, reply.id)).toMatchObject({ id: reply.id })
    for (const refused of [
      await send(viewer, conversation, "May I?").expect(403),
      await stop(viewer, reply.id).expect(403),
      await retry(viewer, reply.id).expect(403),
    ]) {
      expect(refused.body.code).toBe("forbidden")
    }
    expect(await theMessage(owner, reply.id)).toMatchObject({ state: "queued" })

    await stop(owner, reply.id).expect(200)
    const stream = await openStream(viewer, reply.id)
    expect(doneOf((await stream.rest())[0]).state).toBe("cancelled")
    expect(queued).not.toHaveBeenCalled()
  })

  it("lets a member send, stop and try again", async () => {
    const owner = await signUp()
    const member = await aMemberOf(owner, "member")
    const conversation = await aConversation(member)

    const { reply } = await sent(member, conversation)
    await stop(member, reply.id).expect(200)
    await retry(member, reply.id).expect(201)
  })

  it("refuses a service token on every route, whatever its scopes", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    const { reply } = await sent(owner, conversation)
    const { token } = await aServiceTokenIn(db, {
      workspaceId: owner.workspaceId,
      createdBy: owner.userId,
      scopes: ["projects:read"],
    })
    const bearer = (method: "get" | "post", path: string): request.Test =>
      request(app.getHttpServer())
        [method](`${API_BASE_PATH}${path}`)
        .set("Authorization", `Bearer ${token}`)

    await bearer("get", `/conversations/${conversation}/messages`).expect(403)
    await bearer("post", `/conversations/${conversation}/messages`)
      .send({ content: "By token." })
      .expect(403)
    await bearer("get", `/messages/${reply.id}`).expect(403)
    await bearer("get", `/messages/${reply.id}/stream`).expect(403)
    await bearer("post", `/messages/${reply.id}/cancel`).send({}).expect(403)
    await bearer("post", `/messages/${reply.id}/retry`).send({}).expect(403)

    expect(await theMessage(owner, reply.id)).toMatchObject({ state: "queued" })
    expect(await messageRows(owner.workspaceId)).toHaveLength(2)
  })
})

describe("tenant isolation", () => {
  it("answers another workspace's conversation and messages 404 on every route, with nothing read, written or queued", async () => {
    const ada = await signUp()
    const grace = await signUp("Grace Hopper")
    const graces = await aConversation(grace, { title: "Grace's plans" })
    const hers = await sent(grace, graces, "A private question.")
    await beingWritten(grace.workspaceId, hers.reply.id, [
      { kind: "text", payload: { delta: "A private answer." } },
    ])
    queued.mockClear()

    const refusals = [
      await read(`/conversations/${graces}/messages`, ada.cookie).expect(404),
      await send(ada, graces, "Let me in.").expect(404),
      await read(`/messages/${hers.message.id}`, ada.cookie).expect(404),
      await read(`/messages/${hers.reply.id}`, ada.cookie).expect(404),
      await read(`/messages/${hers.reply.id}/stream`, ada.cookie).expect(404),
      await read(
        `/messages/${hers.reply.id}/stream?after=0`,
        ada.cookie
      ).expect(404),
      await stop(ada, hers.reply.id).expect(404),
      await retry(ada, hers.reply.id).expect(404),
    ]
    for (const refused of refusals) {
      expect(refused.body.code).toBe("not_found")
      expect(JSON.stringify(refused.body)).not.toContain("private")
    }

    // Grace's conversation is as she left it: nothing added, nothing stopped.
    const rows = await messageRows(grace.workspaceId)
    expect(rows).toHaveLength(2)
    expect(rows.find((row) => row.id === uuidOf(hers.reply.id))).toMatchObject({
      state: "streaming",
      cancelRequestedAt: null,
    })
    expect(await chunkRows(grace.workspaceId)).toHaveLength(1)
    expect(await messageRows(ada.workspaceId)).toEqual([])
    expect(queued).not.toHaveBeenCalled()
  })

  it("refuses a conversation id from another workspace even beside the caller's own session and workspace", async () => {
    const ada = await signUp()
    const grace = await signUp("Grace Hopper")
    const adas = await aConversation(ada)
    const graces = await aConversation(grace)
    await sent(grace, graces)

    // Ada's own conversation works; Grace's does not, by its id alone.
    await sent(ada, adas)
    await send(ada, graces).expect(404)
    expect(await transcript(ada, adas)).toHaveLength(2)
    expect(await messageRows(grace.workspaceId)).toHaveLength(2)
  })

  it("hides another workspace's messages and stream events from a scope even without its own predicate (RLS)", async () => {
    const ada = await signUp()
    const grace = await signUp("Grace Hopper")
    const graces = await aConversation(grace)
    const hers = await sent(grace, graces)
    await beingWritten(grace.workspaceId, hers.reply.id, [
      { kind: "text", payload: { delta: "Hidden." } },
    ])
    const reply = uuidOf(hers.reply.id)
    const scopes = app.get(TenantScopes)
    const seenFrom = (workspaceId: string) =>
      scopes.run({ workspaceId }, async () => ({
        conversations: await tenantDb()
          .select({ id: conversations.id })
          .from(conversations)
          .where(eq(conversations.id, uuidOf(graces))),
        messages: await tenantDb()
          .select({ id: messages.id })
          .from(messages)
          .where(eq(messages.id, reply)),
        chunks: await tenantDb()
          .select({ seq: messageChunks.seq })
          .from(messageChunks)
          .where(eq(messageChunks.messageId, reply)),
      }))

    expect(await seenFrom(ada.workspaceId)).toEqual({
      conversations: [],
      messages: [],
      chunks: [],
    })
    expect(await seenFrom(grace.workspaceId)).toEqual({
      conversations: [{ id: uuidOf(graces) }],
      messages: [{ id: reply }],
      chunks: [{ seq: 1 }],
    })
    // Nor can a scope write a row into another Workspace.
    await expect(
      scopes.run({ workspaceId: ada.workspaceId }, () =>
        tenantDb()
          .insert(messageChunks)
          .values({
            workspaceId: grace.workspaceId,
            messageId: reply,
            seq: 2,
            kind: "text",
            payload: { delta: "Planted." },
          })
      )
    ).rejects.toThrow()
    expect(await chunkRows(grace.workspaceId)).toHaveLength(1)
  })
})

describe("a model this deployment cannot run", () => {
  it("is 409 provider_unavailable on a message and on a retry, with nothing written or queued", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    const stopped = await sent(owner, conversation)
    await stop(owner, stopped.reply.id).expect(200)
    queued.mockClear()
    const providers = app.get(ProviderAvailability, { strict: false })
    const configured = vi
      .spyOn(providers, "isConfigured")
      .mockImplementation((provider) => provider !== "anthropic")
    try {
      for (const refused of [
        await send(owner, conversation, "Anyone there?").expect(409),
        await retry(owner, stopped.reply.id).expect(409),
      ]) {
        expect(refused.body).toMatchObject({
          type: "urn:acme:problem:provider_unavailable",
          code: "provider_unavailable",
        })
        expect(refused.body.detail).toMatch(/isn't set up/)
      }
      // A conversation on a model whose provider is set up still works.
      const other = await aConversation(owner, { model: "openai:gpt-6.2-sol" })
      await send(owner, other).expect(201)
    } finally {
      configured.mockRestore()
    }
    expect(await messageRows(owner.workspaceId)).toHaveLength(4)
    expect(queued).toHaveBeenCalledTimes(1)
  })
})

describe("the monthly allowance (chatMessagesPerMonth, scope 06)", () => {
  it("refuses the 101st reply of the month on Free as 403 plan_limit_reached", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    await usedReplies(owner.workspaceId, 100)

    const refused = await send(owner, conversation).expect(403)

    expect(refused.body).toMatchObject({
      code: "plan_limit_reached",
      limit: { key: "chatMessagesPerMonth", value: 100 },
      current: 100,
      upgrade_path: "pro",
      detail:
        "The Free plan includes 100 chat messages a month, and this workspace has used 100 this month. Upgrade to Pro for more.",
    })
    expect(isPlanLimitProblem(refused.body)).toBe(true)
    expect(await messageRows(owner.workspaceId)).toHaveLength(100)
    expect(queued).not.toHaveBeenCalled()
  })

  it("counts only this UTC month's replies, and a member's own messages not at all", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    const now = new Date()
    const lastMonth = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15)
    )
    await usedReplies(owner.workspaceId, 100, lastMonth)
    await usedReplies(owner.workspaceId, 98)

    // The 99th and the 100th: each send writes a message too, which is free.
    const first = await sent(owner, conversation)
    await stop(owner, first.reply.id).expect(200)
    const second = await sent(owner, conversation)
    await stop(owner, second.reply.id).expect(200)

    const refused = await send(owner, conversation).expect(403)
    expect(refused.body).toMatchObject({
      code: "plan_limit_reached",
      current: 100,
    })
  })

  it("counts a retry as a reply started, and refuses one past the allowance", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    await usedReplies(owner.workspaceId, 99)
    const { reply } = await sent(owner, conversation)
    await stop(owner, reply.id).expect(200)

    const refused = await retry(owner, reply.id).expect(403)

    expect(refused.body).toMatchObject({
      code: "plan_limit_reached",
      limit: { key: "chatMessagesPerMonth", value: 100 },
      current: 100,
    })
    // The stopped reply is still the conversation's last, not replaced.
    expect(await theMessage(owner, reply.id)).toMatchObject({
      state: "cancelled",
    })
    expect(
      (await transcript(owner, conversation)).map((item) => item.id)
    ).toContain(reply.id)
  })

  it("lifts the limit on Pro", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    await usedReplies(owner.workspaceId, 100)
    await onPlan(db, owner.workspaceId, "pro")

    await send(owner, conversation).expect(201)
  })
})

describe("a reply whose job cannot be queued", () => {
  let errors: MockInstance<Logger["error"]>

  beforeEach(() => {
    errors = vi
      .spyOn(Logger.prototype, "error")
      .mockImplementation(() => undefined)
  })

  afterEach(() => {
    errors.mockRestore()
  })

  it("answers 201, then reads failed in words the reader can act on, and can be tried again", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    queued.mockRejectedValueOnce(new Error("queue unavailable"))

    const response = await send(owner, conversation).expect(201)
    // The rows had committed before the enqueue failed, so the answer stands.
    const { reply } = Sent.parse(response.body).data
    expect(reply.state).toBe("queued")

    const failed = await theMessage(owner, reply.id)
    expect(failed).toMatchObject({
      state: "failed",
      failure: REPLY_FAILURES.notStarted,
      parts: [],
      input_tokens: null,
      output_tokens: null,
    })
    expect(failed.completed_at).not.toBeNull()
    expect(errors).toHaveBeenCalledWith(
      expect.objectContaining({ workspace_id: owner.workspaceId }),
      "after-commit callback failed"
    )
    // Its stream says so at once, rather than waiting for a worker.
    const stream = await openStream(owner, reply.id)
    expect(doneOf((await stream.rest())[0])).toEqual(failed)

    const again = await retry(owner, reply.id).expect(201)
    expect(again.body.data).toMatchObject({ state: "queued" })
  })
})

describe("the worker's path (ADR-010, ADR-014)", () => {
  let worker: Worker | undefined

  /** What the stub model answers a conversation, and what it was sent. */
  interface Script {
    /** The turns for this conversation's `call`-th model call, from 1. */
    turns: (call: number) => readonly StubTurn[]
    /** Every request the model was sent for it, in order. */
    requests: ProviderRequest[]
    /** The first message to send: it carries the word the script is found by. */
    ask: string
  }

  /**
   * The stub model's scripts, by a word in a conversation's first message.
   * This worker also drains the replies that earlier tests on this database
   * left queued; those get the plain answer and are counted by no script.
   */
  const scripts = new Map<string, Script>()
  const PLAIN: readonly StubTurn[] = [{ deltas: ["Hello."] }]

  function aScript(turns: Script["turns"] = () => PLAIN): Script {
    const word = `script-${randomUUID()}`
    const script: Script = {
      turns,
      requests: [],
      ask: `A question for ${word}.`,
    }
    scripts.set(word, script)
    return script
  }

  beforeAll(async () => {
    // A reply here is written by a real worker, a poll at a time.
    vi.setConfig({ testTimeout: 30_000 })
    setDefaultBackendFactory(createPostgresBackend)
    // Every `chat` job this worker's database holds is run with the stub for
    // Anthropic, on the script of the conversation it belongs to; an OpenAI
    // model has no adapter here, as on a deployment whose worker holds no
    // OpenAI key.
    const provider: AiProvider = {
      key: "anthropic",
      contextWindow: () => 200_000,
      run(sentRequest, signal) {
        const first = JSON.stringify(sentRequest.messages[0] ?? null)
        const script = [...scripts].find(([word]) => first.includes(word))?.[1]
        script?.requests.push(structuredClone(sentRequest))
        return new StubProvider("anthropic", {
          tokenCount: 21,
          turns: script?.turns(script.requests.length) ?? PLAIN,
        }).run(sentRequest, signal)
      },
    }
    const scopes = app.get(TenantScopes)
    const processor = new ChatProcessor(
      scopes,
      app.get(MessagesRepository, { strict: false }),
      app.get(MessageChunksRepository, { strict: false }),
      new AiProviderRegistry([provider]),
      new ChatToolRegistry(
        [new ListProjectsTool(app.get(ProjectsRepository, { strict: false }))],
        scopes,
        app.get(WorkspacesRepository, { strict: false })
      )
    )
    worker = new Worker(
      QUEUES.CHAT,
      (job, token) => processor.process(job, token),
      {
        ...queueConfig.workers[QUEUES.CHAT],
        connection: {
          // The harness points it at this Vitest worker's own database.
          connectionString: process.env.DATABASE_URL,
          schema: queueConfig.schema,
          max: queueConfig.poolSize,
          migrate: false,
        } satisfies PostgresPoolConfig as ConnectionOptions,
      }
    )
    for (const level of ["log", "warn", "error", "debug"] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
    }
  })

  afterAll(async () => {
    await worker?.close()
    vi.resetConfig()
  })

  async function settled(account: Account, id: string): Promise<Message> {
    let message: Message | undefined
    await vi.waitFor(
      async () => {
        message = await theMessage(account, id)
        expect(["completed", "failed", "cancelled"]).toContain(message.state)
      },
      { timeout: 20_000, interval: 100 }
    )
    return message!
  }

  it("writes a queued reply to completed, streaming it as it goes, with its text and usage", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    const script = aScript(() => [
      { deltas: ["The ", "answer ", "is ", "forty-two."], delayMs: 150 },
    ])

    const { reply } = await sent(owner, conversation, script.ask)
    const stream = await openStream(owner, reply.id)
    const frames = await stream.rest()

    const done = doneOf(frames.at(-1))
    expect(done).toMatchObject({
      id: reply.id,
      state: "completed",
      parts: [{ type: "text", text: "The answer is forty-two." }],
      failure: null,
      input_tokens: 21,
      output_tokens: 21,
    })
    expect(done.completed_at).not.toBeNull()
    expect(done).toEqual(await theMessage(owner, reply.id))
    // What streamed before it was text, in order, and the start of the reply.
    const streamed = frames.slice(0, -1)
    expect(streamed.every((frame) => frame.event === "text")).toBe(true)
    expect(streamed.map((frame) => frame.id)).toEqual(
      streamed.map((_, index) => index + 1)
    )
    expect(
      "The answer is forty-two.".startsWith(
        streamed
          .map((frame) => chatStreamDataSchemas.text.parse(frame.data).delta)
          .join("")
      )
    ).toBe(true)

    // The model was given the conversation, and the tool it may call.
    expect(script.requests).toHaveLength(1)
    expect(script.requests[0]!.messages).toEqual([
      { role: "user", content: script.ask },
    ])
    expect(script.requests[0]!.tools.map((tool) => tool.name)).toEqual([
      "list_projects",
    ])
    // The message is the truth once it settles: its stream's events are gone.
    expect(await chunkRows(owner.workspaceId)).toEqual([])
  })

  it("gives the model the conversation so far on a second message", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    const script = aScript()
    const first = await sent(owner, conversation, script.ask)
    await settled(owner, first.reply.id)

    const second = await sent(owner, conversation, "Second question.")
    await settled(owner, second.reply.id)

    expect(script.requests.at(-1)!.messages).toEqual([
      { role: "user", content: script.ask },
      { role: "assistant", content: "Hello." },
      { role: "user", content: "Second question." },
    ])
  })

  it("runs the tool the model asks for on the workspace's own projects, and hands the model the result", async () => {
    const owner = await signUp()
    const other = await signUp("Grace Hopper")
    await aProjectIn(db, { workspaceId: owner.workspaceId, name: "Apollo" })
    await aProjectIn(db, { workspaceId: owner.workspaceId, name: "Borealis" })
    await aProjectIn(db, { workspaceId: other.workspaceId, name: "Foreign" })
    const conversation = await aConversation(owner)
    const script = aScript(() => [
      {
        deltas: ["Let me look."],
        toolCalls: [{ name: "list_projects", input: { state: "all" } }],
      },
      { deltas: ["You have two projects."] },
    ])

    const { reply } = await sent(owner, conversation, script.ask)
    const done = await settled(owner, reply.id)

    expect(done).toMatchObject({
      state: "completed",
      failure: null,
      // Two model calls.
      input_tokens: 42,
      output_tokens: 42,
    })
    expect(done.parts).toEqual([
      { type: "text", text: "Let me look." },
      {
        type: "tool_call",
        id: expect.any(String),
        name: "list_projects",
        title: "Looked up projects",
        input: { state: "all" },
        state: "succeeded",
        summary: "Found 2 projects",
      },
      { type: "text", text: "You have two projects." },
    ])

    // The second call carries the tool's result: this Workspace's Projects
    // and no other's.
    expect(script.requests).toHaveLength(2)
    const result = script.requests[1]!.messages.find(
      (item) => item.role === "tool"
    ) as { output: { projects: { name: string; id: string }[] } }
    expect(
      result.output.projects.map((project) => project.name).sort()
    ).toEqual(["Apollo", "Borealis"])
    expect(
      result.output.projects.every((project) => project.id.startsWith("proj_"))
    ).toBe(true)
    expect(JSON.stringify(script.requests)).not.toContain("Foreign")
  })

  it("refuses the tool when the member the reply answers has left the workspace, and tells the model so", async () => {
    const owner = await signUp()
    const member = await aMemberOf(owner, "member")
    await aProjectIn(db, { workspaceId: owner.workspaceId, name: "Apollo" })
    const conversation = await aConversation(member)
    const script = aScript(() => [
      {
        // Slow enough for the Member to be removed before the tool runs.
        deltas: ["Let me look."],
        delayMs: 1_500,
        toolCalls: [{ name: "list_projects", input: {} }],
      },
      { deltas: ["I can't see your projects."] },
    ])

    const { reply } = await sent(member, conversation, script.ask)
    await db
      .delete(members)
      .where(
        and(
          eq(members.workspaceId, owner.workspaceId),
          eq(members.userId, member.userId)
        )
      )
    const done = await settled(owner, reply.id)

    expect(done.state).toBe("completed")
    expect(done.parts[1]).toMatchObject({
      type: "tool_call",
      name: "list_projects",
      state: "failed",
      summary: "Not allowed for the member who asked.",
    })
    const result = script.requests[1]!.messages.find(
      (item) => item.role === "tool"
    )
    expect(result).toMatchObject({
      output: null,
      error: "The member this reply is for is not allowed to use this tool.",
    })
    expect(JSON.stringify(script.requests)).not.toContain("Apollo")
  })

  it("stops after the step cap when the model never stops asking for tools", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    const script = aScript(() => [
      { toolCalls: [{ name: "list_projects", input: {} }] },
    ])

    const { reply } = await sent(owner, conversation, script.ask)
    const done = await settled(owner, reply.id)

    expect(done).toMatchObject({
      state: "failed",
      failure: REPLY_FAILURES.stepLimit,
    })
    // Six model calls, six tool calls, each finished.
    expect(script.requests).toHaveLength(6)
    expect(done.parts).toHaveLength(6)
    expect(
      done.parts.every(
        (part) => part.type === "tool_call" && part.state === "succeeded"
      )
    ).toBe(true)
  })

  it("stops a reply the model is writing: cancelled, with what was written kept", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    const words = Array.from({ length: 80 }, (_, index) => `word${index} `)
    const script = aScript(() => [{ deltas: words, delayMs: 100 }])

    const { reply } = await sent(owner, conversation, script.ask)
    const stream = await openStream(owner, reply.id)
    // Some of it has reached a reader.
    expect((await stream.next())?.event).toBe("text")

    const asked = await stop(owner, reply.id).expect(200)
    expect(["streaming", "cancelled"]).toContain(asked.body.data.state)
    const frames = await stream.rest()
    const done = doneOf(frames.at(-1))

    expect(done).toMatchObject({
      id: reply.id,
      state: "cancelled",
      failure: null,
    })
    const text = messageText(done.parts)
    expect(text.length).toBeGreaterThan(0)
    expect(words.join("").startsWith(text)).toBe(true)
    expect(text.length).toBeLessThan(words.join("").length)
    // The conversation takes another message.
    script.turns = () => PLAIN
    await send(owner, conversation, "Something shorter.").expect(201)
  })

  it("keeps what was written when the provider fails mid-reply, and a retry writes a new reply", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    const script = aScript(() => [
      {
        deltas: ["Partial ", "answer"],
        fail: { code: "transport", retryable: true, afterDeltas: 1 },
      },
    ])

    const { message, reply } = await sent(owner, conversation, script.ask)
    const failed = await settled(owner, reply.id)

    // Not retried: a reader has seen its start.
    expect(script.requests).toHaveLength(1)
    expect(failed).toMatchObject({
      state: "failed",
      failure: REPLY_FAILURES.transport,
      parts: [{ type: "text", text: "Partial " }],
    })

    script.turns = () => [{ deltas: ["A whole answer."] }]
    const again = await retry(owner, reply.id).expect(201)
    const done = await settled(owner, again.body.data.id as string)

    expect(done).toMatchObject({
      state: "completed",
      reply_to: message.id,
      parts: [{ type: "text", text: "A whole answer." }],
    })
    // The model is given the question again, not the failed reply's start.
    expect(script.requests.at(-1)!.messages).toEqual([
      { role: "user", content: script.ask },
    ])
    expect(
      (await transcript(owner, conversation)).map((item) => item.id)
    ).toEqual([message.id, done.id])
  })

  it("tries a reply again by itself when the provider fails before it has written anything", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner)
    const script = aScript((call) =>
      call === 1
        ? [{ fail: { code: "rate_limited", retryable: true } }]
        : [{ deltas: ["Second time lucky."] }]
    )

    const { reply } = await sent(owner, conversation, script.ask)
    const done = await settled(owner, reply.id)

    expect(script.requests).toHaveLength(2)
    expect(done).toMatchObject({
      id: reply.id,
      state: "completed",
      parts: [{ type: "text", text: "Second time lucky." }],
    })
  })

  it("settles a model the worker has no provider for as failed, in the reader's words", async () => {
    const owner = await signUp()
    const conversation = await aConversation(owner, {
      model: "openai:gpt-6.2-sol",
    })
    const script = aScript()

    const { reply } = await sent(owner, conversation, script.ask)
    const failed = await settled(owner, reply.id)

    expect(failed).toMatchObject({
      state: "failed",
      parts: [],
      failure: REPLY_FAILURES.unavailable,
      input_tokens: null,
      output_tokens: null,
    })
    expect(script.requests).toEqual([])
  })
})
