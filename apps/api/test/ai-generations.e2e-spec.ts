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
  aiGenerationSchema,
  cursorPageSchema,
  envelopeSchema,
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
import { eq, sql } from "drizzle-orm"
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
import { aiGenerations, members } from "../src/database/schema/index.js"
import { AiGenerationsProcessor } from "../src/modules/ai/ai-generations.processor.js"
import { AiGenerationsRepository } from "../src/modules/ai/ai-generations.repository.js"
import type { AiQueue } from "../src/modules/ai/ai-generations.service.js"
import { GENERATION_FAILURES } from "../src/modules/ai/core/generation.js"
import { AiProviderRegistry } from "../src/modules/ai/core/providers/ai-provider-registry.js"
import { StubProvider } from "../src/modules/ai/core/providers/stub.js"
import { GENERATE_JOB } from "../src/modules/ai/generate.job.js"
import { ProviderAvailability } from "../src/modules/ai/provider-availability.js"
import { queueConfig } from "../src/queue/queue.config.js"
import { QUEUES } from "../src/queue/queue.constants.js"
import { onPlan, uuidOf, verifyEmail } from "./builders.js"
import { fixtureDatabase } from "./setup/fixture-database.js"

/**
 * AI generations (scope 07) over HTTP against the real PostgreSQL: a Member
 * asks, the API answers `201` with the `queued` generation and queues its
 * `generate` job once the row commits; every Member lists and reads them, a
 * viewer asks for none; a model whose provider this deployment has not
 * configured is `409 provider_unavailable`; Free's monthly allowance is
 * `403 plan_limit_reached`, counted from the start of the UTC month on the
 * database's clock; a generation whose job cannot be queued reads `failed`
 * rather than queued forever; another Workspace's generation is `404`, and
 * row-level security hides it from a scope that forgets its own predicate.
 * Last, the worker's path whole: the
 * job read back off the `ai` queue by a real BullMQ worker running
 * `AiGenerationsProcessor` with the `StubProvider`, settled in the database.
 *
 * Run it with `pnpm --filter api test:e2e` after `pnpm db:up`
 * (its global setup migrates a database per worker).
 */

const PASSWORD = "correct horse battery staple"
const Generation = envelopeSchema(aiGenerationSchema)

let app: INestApplication
let db: Database
let origin: string
let queued: MockInstance<AiQueue["add"]>

beforeAll(async () => {
  const fixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()

  app = configureApp(fixture.createNestApplication({ logger: false }))
  app.useGlobalFilters(new ProblemDetailsFilter())
  await app.init()

  db = fixtureDatabase()
  const config = app.get<ConfigService<Env, true>>(ConfigService)
  origin = config.get("CORS_ORIGIN", { infer: true }).split(",")[0]!.trim()
  // Observed, not replaced: the job still reaches the queue's tables.
  queued = vi.spyOn(app.get<AiQueue>(getQueueToken(QUEUES.AI)), "add")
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

function ask(
  account: Account,
  body: Record<string, unknown> = { prompt: "Draft a welcome email." }
): request.Test {
  return write(`/workspaces/${account.ws}/ai-generations`, account.cookie).send(
    body
  )
}

async function aGeneration(
  account: Account,
  prompt = "Draft a welcome email."
): Promise<string> {
  const created = await ask(account, { prompt }).expect(201)
  return created.body.data.id as string
}

function rowsOf(workspaceId: string) {
  return db
    .select()
    .from(aiGenerations)
    .where(eq(aiGenerations.workspaceId, workspaceId))
}

/** `count` settled generations, written as the owner, at `createdAt`. */
async function history(
  workspaceId: string,
  count: number,
  createdAt?: Date
): Promise<void> {
  await db.insert(aiGenerations).values(
    Array.from({ length: count }, () => ({
      workspaceId,
      model: DEFAULT_MODEL_BINDING,
      prompt: "An earlier prompt.",
      output: "An earlier answer.",
      state: "succeeded" as const,
      inputTokens: 1,
      outputTokens: 1,
      completedAt: createdAt ?? new Date(),
      ...(createdAt ? { createdAt } : {}),
    }))
  )
}

describe("asking for a generation", () => {
  it("answers 201 with the queued generation, and queues its job once it has committed", async () => {
    const owner = await signUp()

    const created = await ask(owner, {
      prompt: "  Draft a welcome email.  ",
    }).expect(201)

    const generation = Generation.parse(created.body).data
    expect(generation).toMatchObject({
      workspace_id: owner.ws,
      created_by: uuidToId(owner.userId, "usr"),
      model: DEFAULT_MODEL_BINDING,
      prompt: "Draft a welcome email.",
      output: null,
      state: "queued",
      failure: null,
      input_tokens: null,
      output_tokens: null,
      completed_at: null,
    })
    expect(queued).toHaveBeenCalledTimes(1)
    expect(queued).toHaveBeenCalledWith(
      GENERATE_JOB,
      {
        workspaceId: owner.workspaceId,
        generationId: uuidOf(generation.id),
        requestId: created.headers[REQUEST_ID_HEADER.toLowerCase()],
      },
      {
        ...queueConfig.jobOptions[QUEUES.AI],
        jobId: `generate/${uuidOf(generation.id)}`,
      }
    )
    const [row] = await rowsOf(owner.workspaceId)
    expect(row).toMatchObject({
      state: "queued",
      prompt: "Draft a welcome email.",
    })
  })

  it("runs the model the request names from the offered ones, and refuses any other", async () => {
    const owner = await signUp()

    const chosen = await ask(owner, {
      prompt: "Summarise our plan.",
      model: "openai:gpt-6.2-sol",
    }).expect(201)
    expect(chosen.body.data.model).toBe("openai:gpt-6.2-sol")

    for (const body of [
      { prompt: "Hi", model: "openai:gpt-9" },
      { prompt: "   " },
      { prompt: "x".repeat(4_001) },
      { prompt: "Hi", workspace_id: owner.ws },
    ]) {
      const refused = await ask(owner, body).expect(422)
      expect(refused.body.code).toBe("validation_failed")
    }
    expect(await rowsOf(owner.workspaceId)).toHaveLength(1)
  })

  it("answers a replayed Idempotency-Key with the first generation, and a reused one with another body 409", async () => {
    const owner = await signUp()
    const key = randomUUID()

    const first = await ask(owner).set(IDEMPOTENCY_KEY_HEADER, key).expect(201)
    const replay = await ask(owner).set(IDEMPOTENCY_KEY_HEADER, key).expect(201)
    expect(replay.body).toEqual(first.body)
    expect(await rowsOf(owner.workspaceId)).toHaveLength(1)
    expect(queued).toHaveBeenCalledTimes(1)

    const mismatch = await ask(owner, { prompt: "Something else." })
      .set(IDEMPOTENCY_KEY_HEADER, key)
      .expect(409)
    expect(mismatch.body.code).toBe("idempotency_mismatch")
    expect(await rowsOf(owner.workspaceId)).toHaveLength(1)
  })
})

describe("reading generations", () => {
  it("lists the workspace's generations newest first, a page at a time", async () => {
    const owner = await signUp()
    const first = await aGeneration(owner, "First.")
    const second = await aGeneration(owner, "Second.")
    const third = await aGeneration(owner, "Third.")

    const page = cursorPageSchema(aiGenerationSchema).parse(
      (
        await read(
          `/workspaces/${owner.ws}/ai-generations?limit=2`,
          owner.cookie
        ).expect(200)
      ).body
    )
    expect(page.data.map((generation) => generation.id)).toEqual([
      third,
      second,
    ])
    expect(page.has_more).toBe(true)

    const rest = (
      await read(
        `/workspaces/${owner.ws}/ai-generations?limit=2&cursor=${page.next_cursor}`,
        owner.cookie
      ).expect(200)
    ).body
    expect(
      rest.data.map((generation: { id: string }) => generation.id)
    ).toEqual([first])
    expect(rest).toMatchObject({ has_more: false, next_cursor: null })
  })

  it("reads one generation by its id alone", async () => {
    const owner = await signUp()
    const id = await aGeneration(owner)

    const detail = Generation.parse(
      (await read(`/ai-generations/${id}`, owner.cookie).expect(200)).body
    ).data
    expect(detail).toMatchObject({
      id,
      workspace_id: owner.ws,
      state: "queued",
    })
  })

  it("answers another workspace's generation 404, an unknown one 404 and a malformed one 422", async () => {
    const ada = await signUp()
    const grace = await signUp("Grace Hopper")
    const graces = await aGeneration(grace)

    const foreign = await read(`/ai-generations/${graces}`, ada.cookie).expect(
      404
    )
    expect(foreign.body.code).toBe("not_found")
    await read(`/ai-generations/${newId("gen")}`, ada.cookie).expect(404)
    for (const id of [randomUUID(), newId("proj")]) {
      const malformed = await read(`/ai-generations/${id}`, ada.cookie).expect(
        422
      )
      expect(malformed.body.errors[0]).toMatchObject({ path: "generationId" })
    }
    const listed = await read(
      `/workspaces/${ada.ws}/ai-generations`,
      ada.cookie
    ).expect(200)
    expect(listed.body.data).toEqual([])
  })

  it("hides another workspace's rows from a scope even without its own predicate (RLS)", async () => {
    const ada = await signUp()
    const grace = await signUp("Grace Hopper")
    const graces = uuidOf(await aGeneration(grace))
    const scopes = app.get(TenantScopes)

    const seen = await scopes.run({ workspaceId: ada.workspaceId }, () =>
      tenantDb()
        .select({ id: aiGenerations.id })
        .from(aiGenerations)
        .where(eq(aiGenerations.id, graces))
    )
    expect(seen).toEqual([])
    const own = await scopes.run({ workspaceId: grace.workspaceId }, () =>
      tenantDb()
        .select({ id: aiGenerations.id })
        .from(aiGenerations)
        .where(eq(aiGenerations.id, graces))
    )
    expect(own).toEqual([{ id: graces }])
  })
})

describe("who may ask", () => {
  it("lets a viewer read the generations, and refuses them one of their own", async () => {
    const owner = await signUp()
    const id = await aGeneration(owner)
    const viewer = await aMemberOf(owner, "viewer")

    await read(`/workspaces/${viewer.ws}/ai-generations`, viewer.cookie).expect(
      200
    )
    await read(`/ai-generations/${id}`, viewer.cookie).expect(200)
    const refused = await ask(viewer).expect(403)
    expect(refused.body).toMatchObject({
      code: "forbidden",
      detail:
        "Only members, admins and the owner can do this. You're a viewer.",
    })
    expect(await rowsOf(owner.workspaceId)).toHaveLength(1)
  })

  it("lets a member ask", async () => {
    const owner = await signUp()
    const member = await aMemberOf(owner, "member")

    const created = await ask(member).expect(201)
    expect(created.body.data.created_by).toBe(uuidToId(member.userId, "usr"))
  })
})

describe("a model this deployment cannot run", () => {
  it("is 409 provider_unavailable, with nothing written or queued", async () => {
    const owner = await signUp()
    const providers = app.get(ProviderAvailability, { strict: false })
    const configured = vi
      .spyOn(providers, "isConfigured")
      .mockImplementation((provider) => provider !== "anthropic")
    try {
      const refused = await ask(owner).expect(409)
      expect(refused.body).toMatchObject({
        type: "urn:acme:problem:provider_unavailable",
        code: "provider_unavailable",
      })
      expect(refused.body.detail).toMatch(/isn't set up/)
      await ask(owner, { prompt: "Hi", model: "openai:gpt-6.2-sol" }).expect(
        201
      )
    } finally {
      configured.mockRestore()
    }
    expect(await rowsOf(owner.workspaceId)).toHaveLength(1)
    expect(queued).toHaveBeenCalledTimes(1)
  })
})

describe("the monthly allowance (generationsPerMonth, scope 06)", () => {
  it("refuses the 51st generation of the month on Free as 403 plan_limit_reached", async () => {
    const owner = await signUp()
    await history(owner.workspaceId, 50)

    const refused = await ask(owner).expect(403)
    expect(refused.body).toMatchObject({
      code: "plan_limit_reached",
      limit: { key: "generationsPerMonth", value: 50 },
      current: 50,
      upgrade_path: "pro",
      detail:
        "The Free plan includes 50 AI generations a month, and this workspace has used 50 this month. Upgrade to Pro for more.",
    })
    expect(isPlanLimitProblem(refused.body)).toBe(true)
    expect(await rowsOf(owner.workspaceId)).toHaveLength(50)
    expect(queued).not.toHaveBeenCalled()
  })

  it("counts only this UTC month's generations", async () => {
    const owner = await signUp()
    const now = new Date()
    const lastMonth = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15)
    )
    await history(owner.workspaceId, 50, lastMonth)
    await history(owner.workspaceId, 49)

    await ask(owner).expect(201)
    await ask(owner).expect(403)
  })

  it("lifts the limit on Pro", async () => {
    const owner = await signUp()
    await history(owner.workspaceId, 50)
    await onPlan(db, owner.workspaceId, "pro")

    await ask(owner).expect(201)
  })

  it("starts the month in UTC on the database's own clock, whatever the session's time zone", async () => {
    const owner = await signUp()
    // The first instant of this month in UTC as the database reads it, and
    // the instant before it: last month's last generation.
    const monthStart = sql`date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'`
    await db.insert(aiGenerations).values(
      [sql`${monthStart} - interval '1 microsecond'`, monthStart].map(
        (createdAt) => ({
          workspaceId: owner.workspaceId,
          model: DEFAULT_MODEL_BINDING,
          prompt: "An earlier prompt.",
          state: "succeeded" as const,
          createdAt,
        })
      )
    )
    const repository = app.get(AiGenerationsRepository, { strict: false })

    const counted = await app
      .get(TenantScopes)
      .run({ workspaceId: owner.workspaceId }, async () => {
        // Fourteen hours east of UTC, where the month turns sooner: a count
        // that followed the session's zone would take the wrong one.
        await tenantDb().execute(sql`set local time zone 'Pacific/Kiritimati'`)
        return repository.countStartedThisMonth(owner.workspaceId)
      })

    expect(counted).toBe(1)
  })
})

describe("a generation whose job cannot be queued", () => {
  let errors: MockInstance<Logger["error"]>

  beforeEach(() => {
    errors = vi
      .spyOn(Logger.prototype, "error")
      .mockImplementation(() => undefined)
  })

  afterEach(() => {
    errors.mockRestore()
  })

  it("answers 201, then reads failed in words the reader can act on, and a retry with its key names the same one", async () => {
    const owner = await signUp()
    const key = randomUUID()
    queued.mockRejectedValueOnce(new Error("queue unavailable"))

    const created = await ask(owner)
      .set(IDEMPOTENCY_KEY_HEADER, key)
      .expect(201)
    // The row had committed before the enqueue failed, so the answer stands.
    expect(created.body.data.state).toBe("queued")
    const id = created.body.data.id as string

    const generation = Generation.parse(
      (await read(`/ai-generations/${id}`, owner.cookie).expect(200)).body
    ).data
    expect(generation).toMatchObject({
      state: "failed",
      failure: GENERATION_FAILURES.notStarted,
      output: null,
      input_tokens: null,
      output_tokens: null,
    })
    expect(generation.completed_at).not.toBeNull()
    expect(errors).toHaveBeenCalledWith(
      expect.objectContaining({ workspace_id: owner.workspaceId }),
      "after-commit callback failed"
    )

    const replay = await ask(owner).set(IDEMPOTENCY_KEY_HEADER, key).expect(201)
    expect(replay.body).toEqual(created.body)
    expect(await rowsOf(owner.workspaceId)).toHaveLength(1)
  })

  it("still counts against the month, as every generation written this month does", async () => {
    const owner = await signUp()
    await history(owner.workspaceId, 49)
    queued.mockRejectedValueOnce(new Error("queue unavailable"))

    await ask(owner).expect(201)
    const refused = await ask(owner).expect(403)
    expect(refused.body).toMatchObject({
      code: "plan_limit_reached",
      current: 50,
    })
  })
})

describe("the worker's path (ADR-010)", () => {
  let worker: Worker | undefined

  beforeAll(async () => {
    setDefaultBackendFactory(createPostgresBackend)
    // Every `ai` job this worker's database holds is run with the stub for
    // Anthropic; an OpenAI model has no adapter here, as on a deployment
    // whose worker holds no OpenAI key.
    const processor = new AiGenerationsProcessor(
      app.get(TenantScopes),
      app.get(AiGenerationsRepository, { strict: false }),
      new AiProviderRegistry([
        new StubProvider("anthropic", { tokenCount: 21 }),
      ])
    )
    worker = new Worker(
      QUEUES.AI,
      (job, token) => processor.process(job, token),
      {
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
  })

  async function settled(account: Account, id: string) {
    let body: ReturnType<typeof Generation.parse> | undefined
    await vi.waitFor(
      async () => {
        body = Generation.parse(
          (await read(`/ai-generations/${id}`, account.cookie).expect(200)).body
        )
        expect(["succeeded", "failed"]).toContain(body.data.state)
      },
      { timeout: 20_000, interval: 100 }
    )
    return body!.data
  }

  it("runs a queued generation to succeeded, with its answer and usage", async () => {
    const owner = await signUp()
    const id = await aGeneration(owner)

    const generation = await settled(owner, id)
    expect(generation).toMatchObject({
      state: "succeeded",
      failure: null,
      input_tokens: 21,
      output_tokens: 21,
    })
    expect(generation.output).toMatch(/^Stub completion [0-9a-f]{64}$/)
    expect(generation.completed_at).not.toBeNull()
  })

  it("settles a model the worker has no provider for as failed, in the reader's words", async () => {
    const owner = await signUp()
    const created = await ask(owner, {
      prompt: "Summarise our plan.",
      model: "openai:gpt-6.2-sol",
    }).expect(201)

    const generation = await settled(owner, created.body.data.id as string)
    expect(generation).toMatchObject({
      state: "failed",
      output: null,
      failure: GENERATION_FAILURES.unavailable,
      input_tokens: null,
      output_tokens: null,
    })
  })
})
