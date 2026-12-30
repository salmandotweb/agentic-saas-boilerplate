import { randomUUID } from "node:crypto"

import { getQueueToken } from "@nestjs/bullmq"
import { Test, type TestingModule } from "@nestjs/testing"
import type { MessagePart } from "@acme/shared/schemas"
import { newUuid } from "@acme/shared/types/ids"
import {
  type ConnectionOptions,
  createPostgresBackend,
  type Job,
  type PostgresPoolConfig,
  setDefaultBackendFactory,
  Worker,
} from "bullmq"
import { eq, inArray, sql } from "drizzle-orm"

import { apiConfig } from "../src/common/api.config.js"
import { IdempotencyRepository } from "../src/common/idempotency/idempotency.repository.js"
import { TenantScopes } from "../src/common/tenant/tenant-scopes.js"
import { CoreModule } from "../src/core.module.js"
import type { Database } from "../src/database/database.types.js"
import {
  conversations,
  idempotencyKeys,
  messageChunks,
  messages,
  oauthStates,
} from "../src/database/schema/index.js"
import { chatConfig } from "../src/modules/chat/chat.config.js"
import {
  REPLY_FAILURES,
  UNFINISHED_TOOL_CALL,
} from "../src/modules/chat/core/reply-outcome.js"
import { MessageChunksRepository } from "../src/modules/chat/message-chunks.repository.js"
import { MessagesRepository } from "../src/modules/chat/messages.repository.js"
import { REPLY_JOB, replyJobId } from "../src/modules/chat/reply.job.js"
import { StuckRepliesService } from "../src/modules/chat/stuck-replies.service.js"
import { MaintenanceWorkerModule } from "../src/modules/maintenance/maintenance-worker.module.js"
import { MaintenanceProcessor } from "../src/modules/maintenance/maintenance.processor.js"
import { MaintenanceRepository } from "../src/modules/maintenance/maintenance.repository.js"
import {
  MAINTENANCE_SCHEDULES,
  type MaintenanceQueue,
  MaintenanceSchedules,
} from "../src/modules/maintenance/maintenance.schedules.js"
import { PRUNE_AUTH_RECORDS_JOB } from "../src/modules/maintenance/prune-auth-records.job.js"
import { PRUNE_IDEMPOTENCY_KEYS_JOB } from "../src/modules/maintenance/prune-idempotency-keys.job.js"
import { SWEEP_STUCK_REPLIES_JOB } from "../src/modules/maintenance/sweep-stuck-replies.job.js"
import { queueConfig } from "../src/queue/queue.config.js"
import { QUEUES } from "../src/queue/queue.constants.js"
import type { JobResult } from "../src/queue/run-job.js"
import { aWorkspace, type BuiltWorkspace } from "./builders.js"
import { fixtureDatabase } from "./setup/fixture-database.js"

/**
 * The worker's scheduled clean-ups of tenant rows (architecture 06 §
 * Scheduled work) against the real PostgreSQL and BullMQ's own tables, as
 * the runtime role: the worker's module graph (`CoreModule` and
 * `MaintenanceWorkerModule`) with nothing mocked. The third scheduled job,
 * `prune-auth-records`, cleans up rows no Workspace owns and has its own
 * file, `auth-prune.e2e-spec.ts`; here it is scheduled and run from the
 * queue with the other two.
 *
 * - `sweep-stuck-replies` settles a reply left `queued` or `streaming` by a
 *   job that is gone, and leaves one whose job may still write it, however
 *   old.
 * - `prune-idempotency-keys` deletes the stored answers past their expiry
 *   and keeps the ones still replayed.
 * - Each works in one Workspace's scope at a time: a clean-up of one
 *   Workspace changes no row of another, and row-level security refuses a
 *   scope that names another Workspace's rows outright.
 * - The schedules are registered with BullMQ once, however often a worker
 *   boots, and a real BullMQ worker runs what they add.
 *
 * Fixtures are written by the owner (`fixtureDatabase`); a `reply` job is a
 * row of `bullmq.job` in the state under test, as `queue-metrics.int-spec.ts`
 * writes one, because a job cannot be left `active` or `failed` any other
 * way without a worker to die. Every assertion reads rows this file made.
 *
 * Run it with `pnpm --filter api test:e2e` after `pnpm db:up`
 * (its global setup migrates a database per worker).
 */

const MODEL = "anthropic:claude-opus-5-6"

/** Well past `chatConfig.sweep.staleAfterMs`. */
const STALE_MINUTES = Math.ceil(chatConfig.sweep.staleAfterMs / 60_000) + 10

/** This Vitest worker's own database, as the queue module reaches it. */
const connection = {
  connectionString: process.env.DATABASE_URL,
  schema: queueConfig.schema,
  max: queueConfig.poolSize,
  migrate: false,
} satisfies PostgresPoolConfig as ConnectionOptions

let worker: TestingModule
let db: Database
let scopes: TenantScopes
let processor: MaintenanceProcessor
let lookups: MaintenanceRepository
let stuckReplies: StuckRepliesService
let messagesRepository: MessagesRepository
let chunksRepository: MessageChunksRepository
let idempotency: IdempotencyRepository
let schedules: MaintenanceSchedules
let queue: MaintenanceQueue

/** The `chat` jobs this file wrote, removed when it ends. */
const replyJobs: string[] = []

beforeAll(async () => {
  setDefaultBackendFactory(createPostgresBackend)
  worker = await Test.createTestingModule({
    imports: [CoreModule, MaintenanceWorkerModule],
  }).compile()
  // Compiling a context puts Nest's console logger in; the suite runs with
  // none, as the others do.
  worker.useLogger(false)
  db = fixtureDatabase()
  scopes = worker.get(TenantScopes)
  processor = worker.get(MaintenanceProcessor)
  lookups = worker.get(MaintenanceRepository)
  stuckReplies = worker.get(StuckRepliesService)
  messagesRepository = worker.get(MessagesRepository)
  chunksRepository = worker.get(MessageChunksRepository)
  idempotency = worker.get(IdempotencyRepository)
  schedules = worker.get(MaintenanceSchedules)
  queue = worker.get<MaintenanceQueue>(getQueueToken(QUEUES.MAINTENANCE))
}, 60_000)

afterAll(async () => {
  for (const { job } of MAINTENANCE_SCHEDULES) {
    await queue?.removeJobScheduler(job)
  }
  if (db) {
    await db.execute(
      sql`delete from bullmq.job where queue = ${QUEUES.MAINTENANCE}`
    )
    if (replyJobs.length > 0) {
      await db.execute(
        sql`delete from bullmq.job where queue = ${QUEUES.CHAT} and id = any(${sql.param(replyJobs)}::text[])`
      )
    }
  }
  await worker?.close()
})

/** A job as its Job Scheduler adds it: a name and an empty payload. */
function aScheduledJob(name: string): Job {
  return {
    id: `repeat:${name}:${Date.now()}`,
    name,
    queueName: QUEUES.MAINTENANCE,
    attemptsMade: 0,
    opts: queueConfig.jobOptions[QUEUES.MAINTENANCE],
    data: {},
  } as unknown as Job
}

const STORED_EVENTS = [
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
] as const

/** What `STORED_EVENTS` amount to once a reply is settled from them. */
const STORED_PARTS = [
  { type: "text", text: "Two are active." },
  expect.objectContaining({
    type: "tool_call",
    id: "call-1",
    state: "failed",
    summary: UNFINISHED_TOOL_CALL,
  }),
]

interface BuiltReply {
  id: string
  conversationId: string
}

/**
 * A conversation with one message and its reply, in flight: `state`, begun
 * `minutesAgo`, with `events` stored as its stream — written when it began,
 * or `writtenMinutesAgo` — and, unless `job` is null, for a job that never
 * reached the queue, its `reply` job in the `chat` queue's table in that
 * state.
 */
async function aReplyInFlight(
  home: BuiltWorkspace,
  options: {
    state: "queued" | "streaming"
    minutesAgo?: number
    writtenMinutesAgo?: number
    job?: string | null
    events?: readonly { kind: string; payload: object }[]
  }
): Promise<BuiltReply> {
  const conversationId = newUuid()
  const questionId = newUuid()
  const id = newUuid()
  const minutesAgo = options.minutesAgo ?? STALE_MINUTES
  const writtenMinutesAgo = options.writtenMinutesAgo ?? minutesAgo
  await db.insert(conversations).values({
    id: conversationId,
    workspaceId: home.workspaceId,
    title: "Which projects are active?",
    model: MODEL,
    createdBy: home.ownerId,
  })
  await db.insert(messages).values({
    id: questionId,
    workspaceId: home.workspaceId,
    conversationId,
    role: "user",
    state: "completed",
    parts: [{ type: "text", text: "Which projects are active?" }],
    createdBy: home.ownerId,
    createdAt: sql`now() - make_interval(mins => ${minutesAgo}) - interval '1 second'`,
    completedAt: sql`now()`,
  })
  await db.insert(messages).values({
    id,
    workspaceId: home.workspaceId,
    conversationId,
    role: "assistant",
    state: options.state,
    model: MODEL,
    replyTo: questionId,
    createdBy: home.ownerId,
    createdAt: sql`now() - make_interval(mins => ${minutesAgo})`,
  })
  const events = options.events ?? []
  if (events.length > 0) {
    await db.insert(messageChunks).values(
      events.map((event, index) => ({
        workspaceId: home.workspaceId,
        messageId: id,
        seq: index + 1,
        kind: event.kind as "text",
        payload: event.payload as Record<string, unknown>,
        createdAt: sql`now() - make_interval(mins => ${writtenMinutesAgo})`,
      }))
    )
  }
  if (options.job) {
    const jobId = replyJobId(id)
    replyJobs.push(jobId)
    await db.execute(sql`
      insert into bullmq.job (queue, id, seq, name, state, priority, added_at_ms)
      values (${QUEUES.CHAT}, ${jobId}, nextval('bullmq.job_seq'), ${REPLY_JOB}, ${options.job}, 0, ${Date.now()})`)
  }
  return { id, conversationId }
}

async function messageRow(id: string) {
  const [row] = await db.select().from(messages).where(eq(messages.id, id))
  if (!row) throw new Error(`No message ${id}`)
  return row
}

function chunksOf(id: string) {
  return db.select().from(messageChunks).where(eq(messageChunks.messageId, id))
}

/** `count` stored answers in a Workspace, expiring `hoursFromNow`. */
async function storedAnswers(
  home: BuiltWorkspace,
  count: number,
  hoursFromNow: number
): Promise<string[]> {
  const rows = Array.from({ length: count }, () => ({
    id: newUuid(),
    workspaceId: home.workspaceId,
    key: `maintenance-${randomUUID()}`,
    requestHash: "0".repeat(64),
    responseStatus: 201,
    responseBody: { data: { id: "proj_fixture" } },
    expiresAt: new Date(Date.now() + hoursFromNow * 60 * 60_000),
  }))
  await db.insert(idempotencyKeys).values(rows)
  return rows.map((row) => row.id)
}

async function answersLeft(ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return []
  const rows = await db
    .select({ id: idempotencyKeys.id })
    .from(idempotencyKeys)
    .where(inArray(idempotencyKeys.id, [...ids]))
  return rows.map((row) => row.id).sort()
}

/** A scope of `workspaceId`, as a job opens one. */
function inScope<T>(workspaceId: string, fn: () => Promise<T>): Promise<T> {
  return scopes.run(
    { workspaceId, statementTimeoutMs: apiConfig.statementTimeouts.mutation },
    fn
  )
}

describe("sweep-stuck-replies", () => {
  it("settles the replies nobody is writing as failed, so their conversations take a message again", async () => {
    const home = await aWorkspace(db)
    // Its worker died twice: BullMQ failed the job with no processor run.
    const died = await aReplyInFlight(home, {
      state: "streaming",
      job: "failed",
      events: STORED_EVENTS,
    })
    // Its job never reached the queue.
    const lost = await aReplyInFlight(home, { state: "queued", job: null })
    // Its job finished without settling it.
    const orphaned = await aReplyInFlight(home, {
      state: "streaming",
      job: "completed",
    })

    await processor.process(aScheduledJob(SWEEP_STUCK_REPLIES_JOB))

    const settled = await messageRow(died.id)
    expect(settled).toMatchObject({
      state: "failed",
      failure: REPLY_FAILURES.interrupted,
      parts: STORED_PARTS,
      inputTokens: null,
      outputTokens: null,
    })
    expect(settled.completedAt).toBeInstanceOf(Date)
    // The message is the truth; the events were its transport.
    await expect(chunksOf(died.id)).resolves.toEqual([])
    for (const reply of [lost, orphaned]) {
      expect(await messageRow(reply.id)).toMatchObject({
        state: "failed",
        failure: REPLY_FAILURES.interrupted,
        parts: [] satisfies MessagePart[],
      })
    }
    // The one in-flight place of each conversation is free again.
    for (const reply of [died, lost, orphaned]) {
      await expect(
        inScope(home.workspaceId, () =>
          messagesRepository.findInFlight(
            home.workspaceId,
            reply.conversationId
          )
        )
      ).resolves.toBeNull()
      await db.insert(messages).values({
        workspaceId: home.workspaceId,
        conversationId: reply.conversationId,
        role: "assistant",
        state: "completed",
        model: MODEL,
        completedAt: new Date(),
      })
    }
  })

  it.each(["active", "waiting", "delayed"])(
    "never touches a reply whose job is %s, however long it has been in flight",
    async (job) => {
      const home = await aWorkspace(db)
      const live = await aReplyInFlight(home, {
        state: job === "active" ? "streaming" : "queued",
        minutesAgo: STALE_MINUTES * 6,
        job,
        events: job === "active" ? STORED_EVENTS : [],
      })
      const before = await messageRow(live.id)
      const chunksBefore = await chunksOf(live.id)

      await processor.process(aScheduledJob(SWEEP_STUCK_REPLIES_JOB))
      await expect(stuckReplies.sweep(home.workspaceId)).resolves.toBe(0)

      expect(await messageRow(live.id)).toEqual(before)
      expect(await chunksOf(live.id)).toEqual(chunksBefore)
    }
  )

  it("leaves a reply whose stream was written to lately, though its job has failed: its worker is still there", async () => {
    const home = await aWorkspace(db)
    // BullMQ failed the job as stalled; the worker only lost its lock.
    const writing = await aReplyInFlight(home, {
      state: "streaming",
      job: "failed",
      events: STORED_EVENTS,
      writtenMinutesAgo: 0,
    })
    const before = await messageRow(writing.id)

    await processor.process(aScheduledJob(SWEEP_STUCK_REPLIES_JOB))
    await expect(stuckReplies.sweep(home.workspaceId)).resolves.toBe(0)

    expect(await messageRow(writing.id)).toEqual(before)
    expect(await chunksOf(writing.id)).toHaveLength(STORED_EVENTS.length)

    // Once its stream has been quiet for the limit, it is one nobody writes.
    await db
      .update(messageChunks)
      .set({
        createdAt: sql`now() - make_interval(secs => ${chatConfig.sweep.quietMs / 1000 + 1})`,
      })
      .where(eq(messageChunks.messageId, writing.id))
    await expect(stuckReplies.sweep(home.workspaceId)).resolves.toBe(1)
    expect(await messageRow(writing.id)).toMatchObject({
      state: "failed",
      failure: REPLY_FAILURES.interrupted,
      parts: STORED_PARTS,
    })
  })

  it("looks at every stale reply of a Workspace, so the ones still waiting do not hide a dead one", async () => {
    const home = await aWorkspace(db)
    const { batch } = chatConfig.sweep
    // A page and more of replies waiting out a backoff, older than the dead one.
    const conversationIds = Array.from({ length: batch + 2 }, () => newUuid())
    const replyIds = conversationIds.map(() => newUuid())
    await db.insert(conversations).values(
      conversationIds.map((id) => ({
        id,
        workspaceId: home.workspaceId,
        title: "Waiting",
        model: MODEL,
        createdBy: home.ownerId,
      }))
    )
    await db.insert(messages).values(
      replyIds.map((id, index) => ({
        id,
        workspaceId: home.workspaceId,
        conversationId: conversationIds[index]!,
        role: "assistant" as const,
        state: "queued" as const,
        model: MODEL,
        createdAt: sql`now() - make_interval(mins => ${STALE_MINUTES * 2})`,
      }))
    )
    const jobIds = replyIds.map(replyJobId)
    replyJobs.push(...jobIds)
    await db.execute(sql`
      insert into bullmq.job (queue, id, seq, name, state, priority, added_at_ms)
      select ${QUEUES.CHAT}, id, nextval('bullmq.job_seq'), ${REPLY_JOB}, 'delayed', 0, ${Date.now()}
      from unnest(${sql.param(jobIds)}::text[]) as id`)
    const dead = await aReplyInFlight(home, { state: "queued", job: null })

    await expect(stuckReplies.sweep(home.workspaceId)).resolves.toBe(1)

    expect(await messageRow(dead.id)).toMatchObject({ state: "failed" })
    const waiting = await db
      .select({ state: messages.state })
      .from(messages)
      .where(inArray(messages.id, replyIds))
    expect(waiting).toHaveLength(batch + 2)
    expect(new Set(waiting.map((row) => row.state))).toEqual(
      new Set(["queued"])
    )
  })

  it("leaves a reply inside the limit alone, even one with no job", async () => {
    const home = await aWorkspace(db)
    const fresh = await aReplyInFlight(home, {
      state: "queued",
      minutesAgo: 1,
      job: null,
    })

    await processor.process(aScheduledJob(SWEEP_STUCK_REPLIES_JOB))

    expect(await messageRow(fresh.id)).toMatchObject({
      state: "queued",
      failure: null,
      completedAt: null,
    })
  })

  it("sweeps one Workspace without touching another's rows", async () => {
    const [home, other] = [await aWorkspace(db), await aWorkspace(db)]
    const mine = await aReplyInFlight(home, {
      state: "streaming",
      job: "failed",
      events: STORED_EVENTS,
    })
    const theirs = await aReplyInFlight(other, {
      state: "streaming",
      job: "failed",
      events: STORED_EVENTS,
    })
    const theirsBefore = await messageRow(theirs.id)
    const theirChunksBefore = await chunksOf(theirs.id)

    await expect(stuckReplies.sweep(home.workspaceId)).resolves.toBe(1)

    expect(await messageRow(mine.id)).toMatchObject({ state: "failed" })
    // The other Workspace's reply is just as dead, and is not this sweep's.
    expect(await messageRow(theirs.id)).toEqual(theirsBefore)
    expect(await chunksOf(theirs.id)).toEqual(theirChunksBefore)
  })

  it("cannot reach another Workspace's reply from a scope that names it: row-level security is the floor", async () => {
    const [home, other] = [await aWorkspace(db), await aWorkspace(db)]
    const theirs = await aReplyInFlight(other, {
      state: "streaming",
      job: "failed",
      events: STORED_EVENTS,
    })
    const theirsBefore = await messageRow(theirs.id)

    // Every statement the sweep makes, asked for the other Workspace's
    // reply from inside this Workspace's scope — as a bug would.
    const reached = await inScope(home.workspaceId, async () => {
      const listed = await messagesRepository.listStaleInFlight(
        other.workspaceId,
        0,
        { after: null, take: 100 }
      )
      const written = await chunksRepository.writtenWithin(
        other.workspaceId,
        theirs.id,
        24 * 60 * 60_000
      )
      const held = await messagesRepository.lockStaleInFlight(
        other.workspaceId,
        theirs.id,
        0
      )
      const stored = await chunksRepository.listForMessage(
        other.workspaceId,
        theirs.id
      )
      const settled = await messagesRepository.settle(
        other.workspaceId,
        theirs.id,
        {
          state: "failed",
          parts: [],
          failure: REPLY_FAILURES.interrupted,
          inputTokens: null,
          outputTokens: null,
        }
      )
      await chunksRepository.deleteForMessage(other.workspaceId, theirs.id)
      return { listed, written, held, stored, settled }
    })

    expect(reached).toEqual({
      listed: [],
      written: false,
      held: null,
      stored: [],
      settled: null,
    })
    expect(await messageRow(theirs.id)).toEqual(theirsBefore)
    expect(await chunksOf(theirs.id)).toHaveLength(STORED_EVENTS.length)
  })

  it("finds the Workspaces holding a stale reply through the lookup, a page at a time, and nothing but their ids", async () => {
    const [first, second, fresh, settled] = [
      await aWorkspace(db),
      await aWorkspace(db),
      await aWorkspace(db),
      await aWorkspace(db),
    ]
    await aReplyInFlight(first, { state: "streaming", job: "active" })
    await aReplyInFlight(second, { state: "queued", job: null })
    await aReplyInFlight(fresh, { state: "queued", minutesAgo: 1, job: null })
    const done = await aReplyInFlight(settled, { state: "queued", job: null })
    await db
      .update(messages)
      .set({ state: "completed", completedAt: new Date() })
      .where(eq(messages.id, done.id))
    const limit = chatConfig.sweep.staleAfterMs

    const all = await lookups.workspacesWithStaleReplies(limit, {
      after: null,
      take: 500,
    })

    expect(all).toEqual(
      expect.arrayContaining([first.workspaceId, second.workspaceId])
    )
    expect(all).not.toContain(fresh.workspaceId)
    expect(all).not.toContain(settled.workspaceId)
    // In id order, each Workspace once.
    expect(all).toEqual([...new Set(all)].sort())
    const [lower, upper] = [first.workspaceId, second.workspaceId].sort()
    const past = await lookups.workspacesWithStaleReplies(limit, {
      after: lower!,
      take: 500,
    })
    expect(past).not.toContain(lower)
    expect(past).toContain(upper)
    await expect(
      lookups.workspacesWithStaleReplies(limit, { after: null, take: 1 })
    ).resolves.toHaveLength(1)
  })
})

describe("prune-idempotency-keys", () => {
  it("deletes each Workspace's stored answers past their expiry and keeps the ones still replayed", async () => {
    const [home, other] = [await aWorkspace(db), await aWorkspace(db)]
    const expired = [
      ...(await storedAnswers(home, 3, -1)),
      ...(await storedAnswers(other, 2, -30)),
    ]
    const live = [
      ...(await storedAnswers(home, 2, 1)),
      ...(await storedAnswers(other, 1, 23)),
    ]

    await processor.process(aScheduledJob(PRUNE_IDEMPOTENCY_KEYS_JOB))

    await expect(answersLeft(expired)).resolves.toEqual([])
    await expect(answersLeft(live)).resolves.toEqual([...live].sort())
  })

  it("works through a backlog larger than one batch", async () => {
    const home = await aWorkspace(db)
    const { batchSize } = apiConfig.idempotencyPrune
    const expired = await storedAnswers(home, batchSize * 2 + 3, -1)
    const [live] = await storedAnswers(home, 1, 1)

    await processor.process(aScheduledJob(PRUNE_IDEMPOTENCY_KEYS_JOB))

    await expect(answersLeft(expired)).resolves.toEqual([])
    await expect(answersLeft([live!])).resolves.toEqual([live])
  })

  it("prunes one Workspace without touching another's rows, and cannot from a scope that names them", async () => {
    const [home, other] = [await aWorkspace(db), await aWorkspace(db)]
    const mine = await storedAnswers(home, 3, -1)
    const theirs = await storedAnswers(other, 2, -1)
    const now = new Date()

    // The other Workspace's rows, asked for from this Workspace's scope.
    await expect(
      inScope(home.workspaceId, () =>
        idempotency.pruneExpired(other.workspaceId, now, 100)
      )
    ).resolves.toBe(0)
    await expect(answersLeft(theirs)).resolves.toEqual([...theirs].sort())

    await expect(
      inScope(home.workspaceId, () =>
        idempotency.pruneExpired(home.workspaceId, now, 100)
      )
    ).resolves.toBe(3)
    await expect(answersLeft(mine)).resolves.toEqual([])
    await expect(answersLeft(theirs)).resolves.toEqual([...theirs].sort())
  })

  it("finds the Workspaces holding an expired answer through the lookup, and nothing but their ids", async () => {
    const [stale, current] = [await aWorkspace(db), await aWorkspace(db)]
    await storedAnswers(stale, 2, -1)
    await storedAnswers(stale, 1, 1)
    await storedAnswers(current, 2, 1)
    const now = new Date()

    const all = await lookups.workspacesWithExpiredKeys(now, {
      after: null,
      take: 500,
    })

    expect(all).toContain(stale.workspaceId)
    expect(all).not.toContain(current.workspaceId)
    expect(all).toEqual([...new Set(all)].sort())
    await expect(
      lookups.workspacesWithExpiredKeys(now, {
        after: stale.workspaceId,
        take: 500,
      })
    ).resolves.not.toContain(stale.workspaceId)
    // By the caller's clock: two hours ago nothing here had expired.
    await expect(
      lookups.workspacesWithExpiredKeys(
        new Date(now.getTime() - 2 * 60 * 60_000),
        { after: null, take: 500 }
      )
    ).resolves.not.toContain(stale.workspaceId)
    // And never ahead of the database's: a later time names no Workspace
    // whose answers are still replayed.
    await expect(
      lookups.workspacesWithExpiredKeys(
        new Date(now.getTime() + 24 * 60 * 60_000),
        { after: null, take: 500 }
      )
    ).resolves.not.toContain(current.workspaceId)
  })
})

describe("the schedules", () => {
  /** The jobs waiting on the `maintenance` queue, by name. */
  async function pending(): Promise<Record<string, number>> {
    const jobs = await queue.getJobs(["waiting", "delayed", "prioritized"])
    const counts: Record<string, number> = {}
    for (const job of jobs) counts[job.name] = (counts[job.name] ?? 0) + 1
    return counts
  }

  it("registers one Job Scheduler per clean-up with BullMQ, however many workers boot", async () => {
    await schedules.onApplicationBootstrap()
    await schedules.onApplicationBootstrap()

    const registered = await queue.getJobSchedulers()
    expect(registered.map((scheduler) => scheduler.key).sort()).toEqual(
      MAINTENANCE_SCHEDULES.map(({ job }) => job).sort()
    )
    for (const { job, everyMs } of MAINTENANCE_SCHEDULES) {
      const scheduler = await queue.getJobScheduler(job)
      expect(scheduler?.name).toBe(job)
      expect(Number(scheduler?.every)).toBe(everyMs)
    }
    // One job due per schedule, not one per boot.
    expect(await pending()).toEqual({
      [SWEEP_STUCK_REPLIES_JOB]: 1,
      [PRUNE_IDEMPOTENCY_KEYS_JOB]: 1,
      [PRUNE_AUTH_RECORDS_JOB]: 1,
    })
  })

  it("has a real BullMQ worker run every clean-up from the queue, and schedules the next of each", async () => {
    vi.setConfig({ testTimeout: 30_000 })
    const home = await aWorkspace(db)
    const dead = await aReplyInFlight(home, {
      state: "streaming",
      job: "failed",
      events: STORED_EVENTS,
    })
    const expired = await storedAnswers(home, 2, -1)
    // An OAuth state nobody came back for: a row no Workspace owns.
    const lapsedState = newUuid()
    await db.insert(oauthStates).values({
      id: lapsedState,
      stateHash: randomUUID(),
      cookieHash: randomUUID(),
      provider: "github",
      expiresAt: new Date(Date.now() - 60_000),
    })
    await schedules.onApplicationBootstrap()

    const ran: { name: string; result: JobResult; attempts?: number }[] = []
    const runner = new Worker<Record<string, never>, JobResult, string>(
      QUEUES.MAINTENANCE,
      (job) => processor.process(job),
      { ...queueConfig.workers[QUEUES.MAINTENANCE], connection }
    )
    runner.on("completed", (job, result) => {
      ran.push({ name: job.name, result, attempts: job.opts.attempts })
    })
    try {
      await vi.waitFor(
        () => {
          expect(ran.map((job) => job.name).sort()).toEqual(
            [
              PRUNE_AUTH_RECORDS_JOB,
              PRUNE_IDEMPOTENCY_KEYS_JOB,
              SWEEP_STUCK_REPLIES_JOB,
            ].sort()
          )
        },
        { timeout: 20_000, interval: 50 }
      )
    } finally {
      await runner.close()
    }

    expect(await messageRow(dead.id)).toMatchObject({
      state: "failed",
      failure: REPLY_FAILURES.interrupted,
      parts: STORED_PARTS,
    })
    await expect(chunksOf(dead.id)).resolves.toEqual([])
    await expect(answersLeft(expired)).resolves.toEqual([])
    await expect(
      db
        .select({ id: oauthStates.id })
        .from(oauthStates)
        .where(eq(oauthStates.id, lapsedState))
    ).resolves.toEqual([])
    for (const job of ran) {
      expect(job.result.items).toBeGreaterThanOrEqual(1)
      // The queue's own options: a run is never retried.
      expect(job.attempts).toBe(1)
    }
    // Each run left the next one waiting for its turn.
    expect(await pending()).toEqual({
      [SWEEP_STUCK_REPLIES_JOB]: 1,
      [PRUNE_IDEMPOTENCY_KEYS_JOB]: 1,
      [PRUNE_AUTH_RECORDS_JOB]: 1,
    })
  })
})

describe("the two lookups", () => {
  it("return nothing for a page size that is absent or negative, and never more than 500 ids", async () => {
    const home = await aWorkspace(db)
    await aReplyInFlight(home, { state: "queued", job: null })
    await storedAnswers(home, 1, -1)

    for (const take of [0, -1]) {
      await expect(
        lookups.workspacesWithStaleReplies(0, { after: null, take })
      ).resolves.toEqual([])
      await expect(
        lookups.workspacesWithExpiredKeys(new Date(), { after: null, take })
      ).resolves.toEqual([])
    }
    const stale = await lookups.workspacesWithStaleReplies(0, {
      after: null,
      take: 1_000_000,
    })
    expect(stale.length).toBeLessThanOrEqual(500)
    expect(stale).toContain(home.workspaceId)
  })

  it("never look at a reply younger than a minute, whatever limit they are asked with", async () => {
    const home = await aWorkspace(db)
    await aReplyInFlight(home, { state: "queued", minutesAgo: 0, job: null })

    for (const staleMs of [0, -1, 59_000]) {
      await expect(
        lookups.workspacesWithStaleReplies(staleMs, { after: null, take: 500 })
      ).resolves.not.toContain(home.workspaceId)
    }
  })
})
