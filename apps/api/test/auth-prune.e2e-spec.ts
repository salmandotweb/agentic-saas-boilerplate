import { randomUUID } from "node:crypto"

import type { INestApplication } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test, type TestingModule } from "@nestjs/testing"
import {
  BROWSER_MARKER_HEADER,
  BROWSER_MARKER_VALUE,
} from "@acme/shared/constants/app"
import { newUuid } from "@acme/shared/types/ids"
import {
  createPostgresBackend,
  type Job,
  setDefaultBackendFactory,
} from "bullmq"
import { eq, inArray } from "drizzle-orm"
import request from "supertest"

import { AppModule } from "../src/app.module.js"
import { configureApp } from "../src/app.setup.js"
import { API_BASE_PATH } from "../src/common/api.constants.js"
import { ProblemDetailsFilter } from "../src/common/problems/problem-details.filter.js"
import type { Env } from "../src/config/env.js"
import { CoreModule } from "../src/core.module.js"
import type { Database } from "../src/database/database.types.js"
import {
  authTokens,
  loginAttempts,
  oauthStates,
  sessions,
} from "../src/database/schema/index.js"
import { authConfig } from "../src/modules/auth/auth.config.js"
import { AuthRepository } from "../src/modules/auth/auth.repository.js"
import { hashSecret } from "../src/modules/auth/core/session-token.js"
import { MaintenanceWorkerModule } from "../src/modules/maintenance/maintenance-worker.module.js"
import { MaintenanceProcessor } from "../src/modules/maintenance/maintenance.processor.js"
import { PRUNE_AUTH_RECORDS_JOB } from "../src/modules/maintenance/prune-auth-records.job.js"
import { queueConfig } from "../src/queue/queue.config.js"
import { QUEUES } from "../src/queue/queue.constants.js"
import { uuidOf } from "./builders.js"
import { fixtureDatabase } from "./setup/fixture-database.js"

/**
 * The worker's scheduled `prune-auth-records` job (architecture 06 §
 * Scheduled work) against the real PostgreSQL, as the runtime role: the API
 * as a browser reaches it, and the worker's module graph (`CoreModule` and
 * `MaintenanceWorkerModule`) beside it, with nothing mocked.
 *
 * - A session, an emailed token and an OAuth state past their expiry, and a
 *   sign-in failure that has left the lockout window, are deleted; the ones
 *   still in use stay.
 * - Nobody who is signed in is signed out: a session is deleted only once
 *   its expiry has passed, and by then it was already refused.
 * - A lockout still standing is left standing.
 * - A row goes only when the database's clock says it has expired too, so a
 *   worker whose clock runs ahead deletes nothing still in use.
 *
 * These rows belong to no Workspace, so the job opens no tenant scope; that
 * it asks no lookup and opens none is `maintenance.processor.spec.ts`'s.
 * The prune is of the whole table, so it may also delete an expired row an
 * earlier file left in this worker's database; every assertion here reads
 * rows this file made.
 *
 * Run it with `pnpm --filter api test:e2e` after `pnpm db:up`.
 */

const PASSWORD = "correct horse battery staple"
const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS

let app: INestApplication
let worker: TestingModule
let db: Database
let processor: MaintenanceProcessor
let origin: string

beforeAll(async () => {
  setDefaultBackendFactory(createPostgresBackend)
  const fixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()
  app = configureApp(fixture.createNestApplication({ logger: false }))
  app.useGlobalFilters(new ProblemDetailsFilter())
  await app.init()

  worker = await Test.createTestingModule({
    imports: [CoreModule, MaintenanceWorkerModule],
  }).compile()
  // Compiling a second context puts Nest's console logger back; the app
  // ran with none, and so does this.
  worker.useLogger(false)
  processor = worker.get(MaintenanceProcessor)

  db = fixtureDatabase()
  origin = app
    .get<ConfigService<Env, true>>(ConfigService)
    .get("CORS_ORIGIN", { infer: true })
    .split(",")[0]!
    .trim()
}, 60_000)

afterAll(async () => {
  await worker?.close()
  await app?.close()
})

/** The job as its Job Scheduler adds it: a name and an empty payload. */
function prune() {
  return processor.process({
    id: `repeat:${PRUNE_AUTH_RECORDS_JOB}:${Date.now()}`,
    name: PRUNE_AUTH_RECORDS_JOB,
    queueName: QUEUES.MAINTENANCE,
    attemptsMade: 0,
    opts: queueConfig.jobOptions[QUEUES.MAINTENANCE],
    data: {},
  } as unknown as Job)
}

/** A write as `apps/web`'s `api()` sends it: an allowed Origin and the marker. */
function post(path: string): request.Test {
  return request(app.getHttpServer())
    .post(`${API_BASE_PATH}${path}`)
    .set("Origin", origin)
    .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
}

function me(cookie: string): request.Test {
  return request(app.getHttpServer())
    .get(`${API_BASE_PATH}/auth/me`)
    .set("Cookie", cookie)
}

/** The `name=value` pair a browser would send back. */
function cookieOf(response: request.Response): string {
  const header = response.headers["set-cookie"] as unknown as
    string[] | undefined
  const line = (header ?? []).find((value) =>
    value.startsWith(`${authConfig.cookieName}=`)
  )
  if (!line) throw new Error("The response set no session cookie")
  return line.split(";")[0]!
}

async function signUp() {
  const email = `e2e-${randomUUID()}@example.com`
  const response = await post("/auth/register")
    .send({ email, password: PASSWORD, name: "Ada Lovelace" })
    .expect(201)
  return {
    email,
    cookie: cookieOf(response),
    userId: uuidOf(response.body.data.user.id as string),
  }
}

function signIn(email: string, password = PASSWORD): request.Test {
  return post("/auth/login").send({ email, password })
}

/** The `sessions` row behind a cookie. */
async function sessionOf(cookie: string) {
  const secret = cookie.slice(cookie.indexOf("=") + 1)
  const [row] = await db
    .select()
    .from(sessions)
    .where(eq(sessions.secretHash, hashSecret(secret)))
  return row ?? null
}

function at(msFromNow: number): Date {
  return new Date(Date.now() + msFromNow)
}

/** Which of `ids` a table still holds. */
async function left(
  table:
    | typeof sessions
    | typeof authTokens
    | typeof oauthStates
    | typeof loginAttempts,
  ids: readonly string[]
): Promise<string[]> {
  const rows = await db
    .select({ id: table.id })
    .from(table)
    .where(inArray(table.id, [...ids]))
  return rows.map((row) => row.id).sort()
}

describe("prune-auth-records", () => {
  it("deletes sessions, tokens, OAuth states and sign-in failures past their time, and keeps the ones still in use", async () => {
    const { userId, email } = await signUp()
    const gone = {
      session: newUuid(),
      token: newUuid(),
      state: newUuid(),
      attempt: newUuid(),
    }
    const kept = {
      session: newUuid(),
      token: newUuid(),
      state: newUuid(),
      attempt: newUuid(),
    }
    const window = authConfig.loginAttempts.windowMinutes * MINUTE_MS
    await db.insert(sessions).values([
      {
        id: gone.session,
        userId,
        secretHash: hashSecret(randomUUID()),
        expiresAt: at(-MINUTE_MS),
      },
      {
        id: kept.session,
        userId,
        secretHash: hashSecret(randomUUID()),
        expiresAt: at(HOUR_MS),
      },
    ])
    await db.insert(authTokens).values([
      {
        id: gone.token,
        userId,
        kind: "password_reset",
        tokenHash: hashSecret(randomUUID()),
        expiresAt: at(-MINUTE_MS),
      },
      {
        id: kept.token,
        userId,
        kind: "password_reset",
        tokenHash: hashSecret(randomUUID()),
        expiresAt: at(HOUR_MS),
      },
    ])
    await db.insert(oauthStates).values([
      {
        id: gone.state,
        stateHash: hashSecret(randomUUID()),
        cookieHash: hashSecret(randomUUID()),
        provider: "github",
        expiresAt: at(-MINUTE_MS),
      },
      {
        id: kept.state,
        stateHash: hashSecret(randomUUID()),
        cookieHash: hashSecret(randomUUID()),
        provider: "github",
        expiresAt: at(HOUR_MS),
      },
    ])
    await db.insert(loginAttempts).values([
      { id: gone.attempt, email, createdAt: at(-window - MINUTE_MS) },
      { id: kept.attempt, email, createdAt: at(-MINUTE_MS) },
    ])

    const result = await prune()

    expect(result.items).toBeGreaterThanOrEqual(4)
    await expect(left(sessions, [gone.session, kept.session])).resolves.toEqual(
      [kept.session]
    )
    await expect(left(authTokens, [gone.token, kept.token])).resolves.toEqual([
      kept.token,
    ])
    await expect(left(oauthStates, [gone.state, kept.state])).resolves.toEqual([
      kept.state,
    ])
    await expect(
      left(loginAttempts, [gone.attempt, kept.attempt])
    ).resolves.toEqual([kept.attempt])
  })

  it("signs nobody out: a session in use answers before and after, its row as it was", async () => {
    const { cookie, email } = await signUp()
    // A second browser, and one whose session ends in five minutes.
    const second = cookieOf(await signIn(email).expect(200))
    const ending = cookieOf(await signIn(email).expect(200))
    await db
      .update(sessions)
      .set({ expiresAt: at(5 * MINUTE_MS) })
      .where(eq(sessions.id, (await sessionOf(ending))!.id))
    const before = {
      first: await sessionOf(cookie),
      second: await sessionOf(second),
      ending: await sessionOf(ending),
    }
    for (const session of [cookie, second, ending]) {
      await me(session).expect(200)
    }

    await prune()

    for (const session of [cookie, second, ending]) {
      await me(session).expect(200)
    }
    expect(await sessionOf(cookie)).toEqual(before.first)
    expect(await sessionOf(second)).toEqual(before.second)
    expect(await sessionOf(ending)).toEqual(before.ending)
  })

  it("deletes a session only once it was already refused, so the prune changes no answer", async () => {
    const { cookie, email } = await signUp()
    const lapsed = cookieOf(await signIn(email).expect(200))
    const row = (await sessionOf(lapsed))!
    await db
      .update(sessions)
      .set({ expiresAt: at(-MINUTE_MS) })
      .where(eq(sessions.id, row.id))
    await me(lapsed).expect(401)

    await prune()

    expect(await sessionOf(lapsed)).toBeNull()
    await me(lapsed).expect(401)
    // The same account's live session is its own row, and untouched.
    await me(cookie).expect(200)
  })

  it("leaves a lockout standing, and lets go only of the failures that left the window", async () => {
    const { email } = await signUp()
    const { limit, windowMinutes } = authConfig.loginAttempts
    await db.insert(loginAttempts).values(
      Array.from({ length: limit }, () => ({
        email,
        createdAt: at(-MINUTE_MS),
      }))
    )
    await signIn(email).expect(429)
    // Written after that sign-in: the check itself lets an address's old
    // failures go, and these are the prune's to delete.
    const old = Array.from({ length: 3 }, () => newUuid())
    await db.insert(loginAttempts).values(
      old.map((id) => ({
        id,
        email,
        createdAt: at(-(windowMinutes + 1) * MINUTE_MS),
      }))
    )

    await prune()

    await expect(left(loginAttempts, old)).resolves.toEqual([])
    const held = await db
      .select({ id: loginAttempts.id })
      .from(loginAttempts)
      .where(eq(loginAttempts.email, email))
    expect(held).toHaveLength(limit)
    await signIn(email).expect(429)
  })

  it("works through a backlog larger than one batch in one run", async () => {
    const { batchSize } = authConfig.prune
    const email = `e2e-${randomUUID()}@example.com`
    const stale = at(-HOUR_MS)
    const old = Array.from({ length: batchSize * 2 + 3 }, () => newUuid())
    const recent = newUuid()
    await db
      .insert(loginAttempts)
      .values([
        ...old.map((id) => ({ id, email, createdAt: stale })),
        { id: recent, email, createdAt: at(-MINUTE_MS) },
      ])

    const result = await prune()

    expect(result.items).toBeGreaterThanOrEqual(old.length)
    await expect(left(loginAttempts, [...old, recent])).resolves.toEqual([
      recent,
    ])
  })

  it("holds a row to the database's clock too: a worker whose clock runs ahead deletes nothing still in use", async () => {
    const { cookie, userId, email } = await signUp()
    const token = newUuid()
    const state = newUuid()
    const attempt = newUuid()
    await db.insert(authTokens).values({
      id: token,
      userId,
      kind: "verify_email",
      tokenHash: hashSecret(randomUUID()),
      expiresAt: at(HOUR_MS),
    })
    await db.insert(oauthStates).values({
      id: state,
      stateHash: hashSecret(randomUUID()),
      cookieHash: hashSecret(randomUUID()),
      provider: "google",
      expiresAt: at(5 * MINUTE_MS),
    })
    await db
      .insert(loginAttempts)
      .values({ id: attempt, email, createdAt: at(-MINUTE_MS) })
    const session = (await sessionOf(cookie))!

    // The repository as a worker a year ahead of the database would call it.
    await worker
      .get(AuthRepository)
      .pruneExpired(at(365 * 24 * HOUR_MS), authConfig.prune.batchSize)

    expect(await sessionOf(cookie)).toEqual(session)
    await me(cookie).expect(200)
    await expect(left(authTokens, [token])).resolves.toEqual([token])
    await expect(left(oauthStates, [state])).resolves.toEqual([state])
    await expect(left(loginAttempts, [attempt])).resolves.toEqual([attempt])
  })

  it("is safe to run again: a second run leaves what the first left", async () => {
    const { cookie } = await signUp()
    const session = (await sessionOf(cookie))!

    await prune()
    await prune()

    expect(await sessionOf(cookie)).toEqual(session)
    await me(cookie).expect(200)
  })
})
