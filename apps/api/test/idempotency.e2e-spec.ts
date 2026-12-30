import { randomUUID } from "node:crypto"

import type { INestApplication } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"
import {
  BROWSER_MARKER_HEADER,
  BROWSER_MARKER_VALUE,
  IDEMPOTENCY_KEY_HEADER,
} from "@acme/shared/constants/app"
import {
  envelopeSchema,
  invitationSchema,
  projectSchema,
  sessionEnvelopeSchema,
} from "@acme/shared/schemas"
import { and, count, eq, sql } from "drizzle-orm"
import type { Pool } from "pg"
import request from "supertest"
import type { MockInstance } from "vitest"

import { AppModule } from "../src/app.module.js"
import { configureApp } from "../src/app.setup.js"
import { API_BASE_PATH } from "../src/common/api.constants.js"
import { ProblemDetailsFilter } from "../src/common/problems/problem-details.filter.js"
import type { Env } from "../src/config/env.js"
import type { Database } from "../src/database/database.types.js"
import { PG_POOL } from "../src/database/inject-database.decorator.js"
import {
  auditEvents,
  idempotencyKeys,
  invitations,
  members,
  projects,
  workspaces,
} from "../src/database/schema/index.js"
import type { MailQueue } from "../src/modules/mail/mail.service.js"
import {
  mailQueuedTo,
  spyOnMailQueue,
  uuidOf,
  verifyEmail,
  waitingBehind,
} from "./builders.js"
import { fixtureDatabase } from "./setup/fixture-database.js"

/**
 * `Idempotency-Key` on the invite, `POST /workspaces/:workspaceId/members`
 * (scope 10, "Idempotency"; architecture 04 § Idempotency), and on every
 * other `POST` that creates — a Project, the example resource — over HTTP
 * against the real PostgreSQL: a replay is the first answer again, byte for
 * byte, with nothing written or mailed twice; the same key with another
 * request is `409 idempotency_mismatch`; a key whose first request is still
 * running is `409 conflict` with `Retry-After: 1`; and the stored answer
 * commits with the change, so a refused request stores no key and its retry
 * runs again.
 *
 * Run it with `pnpm --filter api test:e2e` after `pnpm db:up`
 * (its global setup migrates a database per worker).
 */

const PASSWORD = "correct horse battery staple"
const TEMPLATE = "workspace-invitation"

let app: INestApplication
let db: Database
let pool: Pool
let origin: string
let mail: MockInstance<MailQueue["add"]>

beforeAll(async () => {
  const fixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()

  app = configureApp(fixture.createNestApplication({ logger: false }))
  app.useGlobalFilters(new ProblemDetailsFilter())
  await app.init()

  db = fixtureDatabase()
  pool = app.get<Pool>(PG_POOL)
  mail = spyOnMailQueue(app)
  const config = app.get<ConfigService<Env, true>>(ConfigService)
  origin = config.get("CORS_ORIGIN", { infer: true }).split(",")[0]!.trim()
})

afterAll(async () => {
  await app?.close()
})

function freshEmail(): string {
  return `e2e-${randomUUID()}@example.com`
}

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

interface Account {
  cookie: string
  userId: string
  /** The home sign-up made, where the account is `owner` (Free: 3 seats). */
  ws: string
}

/** A signed-up account whose address is confirmed, so it may invite. */
async function signUp(): Promise<Account> {
  const response = await request(app.getHttpServer())
    .post(`${API_BASE_PATH}/auth/register`)
    .set("Origin", origin)
    .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
    .send({ email: freshEmail(), password: PASSWORD, name: "Ada Lovelace" })
    .expect(201)
  await verifyEmail(db, uuidOf(response.body.data.user.id as string))
  const cookie = (response.headers["set-cookie"] as unknown as string[])
    .find((line) => line.startsWith("acme_session="))!
    .split(";")[0]!
  const session = sessionEnvelopeSchema.parse(
    (
      await request(app.getHttpServer())
        .get(`${API_BASE_PATH}/auth/me`)
        .set("Cookie", cookie)
        .expect(200)
    ).body.data
  )
  return { cookie, userId: session.user.id, ws: session.workspaces[0]!.id }
}

/** The invite as the web's dialog sends it, with `key` when there is one. */
function invite(
  inviter: Account,
  email: string,
  key?: string,
  role = "viewer"
): request.Test {
  const test = write(
    "post",
    `/workspaces/${inviter.ws}/members`,
    inviter.cookie
  )
  return (key ? test.set(IDEMPOTENCY_KEY_HEADER, key) : test).send({
    email,
    role,
  })
}

/** Another account, a Member of `home`'s Workspace at `role`, acting in it. */
async function aMemberOf(home: Account, role: "admin"): Promise<Account> {
  const member = await signUp()
  await db.insert(members).values({
    workspaceId: uuidOf(home.ws),
    userId: uuidOf(member.userId),
    role,
  })
  return { ...member, ws: home.ws }
}

async function invitationsTo(email: string) {
  return db.select().from(invitations).where(eq(invitations.email, email))
}

async function invitedRows(home: Account) {
  return db
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.workspaceId, uuidOf(home.ws)),
        eq(auditEvents.event, "member.invited")
      )
    )
}

async function storedKey(home: Account, key: string) {
  return db
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.workspaceId, uuidOf(home.ws)),
        eq(idempotencyKeys.key, key)
      )
    )
}

/** The most pooled connections checked out at once while `fn` runs. */
async function peakConnections(fn: () => Promise<unknown>): Promise<number> {
  let out = 0
  let peak = 0
  const acquire = () => {
    out += 1
    peak = Math.max(peak, out)
  }
  const release = () => {
    out -= 1
  }
  pool.on("acquire", acquire)
  pool.on("release", release)
  try {
    await fn()
  } finally {
    pool.off("acquire", acquire)
    pool.off("release", release)
  }
  return peak
}

describe("a replayed Idempotency-Key", () => {
  it("returns the identical status and body, and invites and mails once", async () => {
    const home = await signUp()
    const email = freshEmail()
    const key = randomUUID()

    const first = await invite(home, email, key).expect(201)
    const replay = await invite(home, email, key).expect(201)

    expect(replay.text).toBe(first.text)
    expect(replay.headers["content-type"]).toBe(first.headers["content-type"])
    expect(invitationSchema.parse(replay.body.data)).toMatchObject({
      email,
      role: "viewer",
      state: "pending",
    })
    // The handler ran once: one row, one link, one audit event.
    expect(await invitationsTo(email)).toHaveLength(1)
    expect(mailQueuedTo(mail, email, TEMPLATE)).toHaveLength(1)
    expect(await invitedRows(home)).toHaveLength(1)
    expect(await storedKey(home, key)).toMatchObject([{ responseStatus: 201 }])
  })

  it("replays the first answer even once the invitation has moved on", async () => {
    const home = await signUp()
    const email = freshEmail()
    const key = randomUUID()
    const first = await invite(home, email, key).expect(201)
    await write(
      "delete",
      `/workspaces/${home.ws}/invitations/${first.body.data.id}`,
      home.cookie
    ).expect(204)

    // Not a new invite of the revoked address: the retry of the first one.
    const replay = await invite(home, email, key).expect(201)
    expect(replay.text).toBe(first.text)
    expect(mailQueuedTo(mail, email, TEMPLATE)).toHaveLength(1)
  })

  it("holds one pooled connection at a time through the invite and its replay", async () => {
    const home = await signUp()
    const email = freshEmail()
    const key = randomUUID()
    const peak = await peakConnections(async () => {
      await invite(home, email, key).expect(201)
      await invite(home, email, key).expect(201)
    })
    expect(peak).toBe(1)
  })
})

describe("the same Idempotency-Key with a different request", () => {
  it("is 409 idempotency_mismatch, and the second address is neither invited nor mailed", async () => {
    const home = await signUp()
    const key = randomUUID()
    const other = freshEmail()
    await invite(home, freshEmail(), key).expect(201)

    const refused = await invite(home, other, key).expect(409)
    expect(refused.headers["content-type"]).toMatch(
      /^application\/problem\+json/
    )
    expect(refused.body).toMatchObject({
      type: "urn:acme:problem:idempotency_mismatch",
      status: 409,
      code: "idempotency_mismatch",
      detail:
        "This Idempotency-Key was already used for a different request. Send a new key for a new action.",
    })
    expect(await invitationsTo(other)).toHaveLength(0)
    expect(mailQueuedTo(mail, other, TEMPLATE)).toHaveLength(0)
    expect(await invitedRows(home)).toHaveLength(1)
  })

  it("is a mismatch from another Member of the Workspace, never their answer", async () => {
    const home = await signUp()
    const admin = await aMemberOf(home, "admin")
    const email = freshEmail()
    const key = randomUUID()
    await invite(home, email, key).expect(201)

    const refused = await invite(admin, email, key).expect(409)
    expect(refused.body.code).toBe("idempotency_mismatch")
  })

  it("is a key of its own in another Workspace", async () => {
    const one = await signUp()
    const two = await signUp()
    const key = randomUUID()
    const email = freshEmail()

    const first = await invite(one, email, key).expect(201)
    const second = await invite(two, email, key).expect(201)
    expect(second.body.data.id).not.toBe(first.body.data.id)
    expect(second.body.data.workspace_id).toBe(two.ws)
  })

  it("is a mismatch when the route no longer answers with the stored status, never the old body under the new one", async () => {
    const home = await signUp()
    const email = freshEmail()
    const key = randomUUID()
    await invite(home, email, key).expect(201)
    // As if a deploy inside the key's lifetime had moved the invite to 200:
    // Nest replies with the route's status, so the stored one cannot be sent.
    await db
      .update(idempotencyKeys)
      .set({ responseStatus: 200 })
      .where(eq(idempotencyKeys.workspaceId, uuidOf(home.ws)))

    const refused = await invite(home, email, key).expect(409)
    expect(refused.body).toMatchObject({
      code: "idempotency_mismatch",
      detail:
        "This Idempotency-Key was answered by an earlier version of this route, so its answer cannot be replayed. Send a new key for a new action.",
    })
    expect(await invitationsTo(email)).toHaveLength(1)
    expect(mailQueuedTo(mail, email, TEMPLATE)).toHaveLength(1)
  })
})

describe("an Idempotency-Key whose first request is still running", () => {
  it("is 409 conflict with Retry-After: 1, and then the first answer", async () => {
    const home = await signUp()
    const email = freshEmail()
    const key = randomUUID()

    let first: Promise<request.Response> | undefined
    let meanwhile: request.Response | undefined
    // The first invite takes the key, then waits on the Workspace row this
    // test holds the way a plan check does (`FOR NO KEY UPDATE`).
    await db.transaction(async (tx) => {
      await tx
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(eq(workspaces.id, uuidOf(home.ws)))
        .for("no key update")
      const { rows } = await tx.execute<{ pid: number }>(
        sql`select pg_backend_pid() as pid`
      )
      first = invite(home, email, key).then((response) => response)
      await waitingBehind(db, rows[0]!.pid, 1)

      meanwhile = await invite(home, email, key)
    })

    expect(meanwhile!.status).toBe(409)
    expect(meanwhile!.headers["retry-after"]).toBe("1")
    expect(meanwhile!.body).toMatchObject({
      code: "conflict",
      detail:
        "A request with this Idempotency-Key is still in progress. Retry in a second.",
    })

    const answered = await first!
    expect(answered.status).toBe(201)
    const retry = await invite(home, email, key).expect(201)
    expect(retry.text).toBe(answered.text)
    expect(await invitationsTo(email)).toHaveLength(1)
    expect(mailQueuedTo(mail, email, TEMPLATE)).toHaveLength(1)
  })
})

describe("an invite that does not commit", () => {
  it("stores no key, so its retry runs again once the refusal no longer holds", async () => {
    const home = await signUp()
    const held = await invite(home, freshEmail()).expect(201)
    await invite(home, freshEmail()).expect(201)
    const waiting = freshEmail()
    const key = randomUUID()

    // Free's three seats are the owner and two open invitations.
    const refused = await invite(home, waiting, key).expect(403)
    expect(refused.body.code).toBe("plan_limit_reached")
    expect(await storedKey(home, key)).toHaveLength(0)

    await write(
      "delete",
      `/workspaces/${home.ws}/invitations/${held.body.data.id}`,
      home.cookie
    ).expect(204)
    const retried = await invite(home, waiting, key).expect(201)
    expect(retried.body.data.email).toBe(waiting)
    expect(mailQueuedTo(mail, waiting, TEMPLATE)).toHaveLength(1)
    expect(await storedKey(home, key)).toHaveLength(1)
  })

  it("stores nothing for a body the route refuses, whatever the key", async () => {
    const home = await signUp()
    const key = randomUUID()
    await write("post", `/workspaces/${home.ws}/members`, home.cookie)
      .set(IDEMPOTENCY_KEY_HEADER, key)
      .send({ email: "not an address", role: "viewer" })
      .expect(422)
    expect(await storedKey(home, key)).toHaveLength(0)
  })
})

describe("an expired Idempotency-Key", () => {
  it("is free again: the next request with it runs and takes the row over", async () => {
    const home = await signUp()
    const key = randomUUID()
    await invite(home, freshEmail(), key).expect(201)
    await db
      .update(idempotencyKeys)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(idempotencyKeys.workspaceId, uuidOf(home.ws)))

    const next = freshEmail()
    const answered = await invite(home, next, key).expect(201)
    expect(answered.body.data.email).toBe(next)
    const [row] = await storedKey(home, key)
    expect(row!.expiresAt.getTime()).toBeGreaterThan(Date.now())
    expect(row!.responseBody).toEqual(answered.body)
  })
})

describe("a malformed Idempotency-Key", () => {
  it("is 422 on the header, and nothing is invited", async () => {
    const home = await signUp()
    const email = freshEmail()
    const refused = await invite(home, email, "two keys").expect(422)
    expect(refused.body).toMatchObject({
      code: "validation_failed",
      errors: [{ path: IDEMPOTENCY_KEY_HEADER, code: "invalid_format" }],
    })
    expect(await invitationsTo(email)).toHaveLength(0)
  })
})

/** A Project create as the web's dialog sends it, keyed with `key`. */
function createProject(home: Account, key: string, name: string): request.Test {
  return write("post", `/workspaces/${home.ws}/projects`, home.cookie)
    .set(IDEMPOTENCY_KEY_HEADER, key)
    .send({ name })
}

async function projectsIn(home: Account): Promise<number> {
  const [row] = await db
    .select({ rows: count() })
    .from(projects)
    .where(eq(projects.workspaceId, uuidOf(home.ws)))
  return row!.rows
}

describe("POST /workspaces/:workspaceId/projects with an Idempotency-Key", () => {
  it("replays the identical status and body, and creates once", async () => {
    const home = await signUp()
    const key = randomUUID()

    const first = await createProject(home, key, "Keyed").expect(201)
    const replay = await createProject(home, key, "Keyed").expect(201)

    expect(replay.text).toBe(first.text)
    expect(envelopeSchema(projectSchema).parse(replay.body).data).toMatchObject(
      { name: "Keyed", workspace_id: home.ws }
    )
    expect(await projectsIn(home)).toBe(1)
    expect(await storedKey(home, key)).toMatchObject([{ responseStatus: 201 }])
    const created = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.workspaceId, uuidOf(home.ws)),
          eq(auditEvents.event, "project.created")
        )
      )
    expect(created).toHaveLength(1)
  })

  it("is 409 idempotency_mismatch with a different body, and creates nothing more", async () => {
    const home = await signUp()
    const key = randomUUID()
    await createProject(home, key, "First").expect(201)

    const refused = await createProject(home, key, "Second").expect(409)
    expect(refused.body).toMatchObject({
      status: 409,
      code: "idempotency_mismatch",
    })
    expect(await projectsIn(home)).toBe(1)
  })

  it("stores no key for a create the plan refuses, so its retry runs once a slot is free", async () => {
    const home = await signUp()
    const held: string[] = []
    for (const name of ["First", "Second", "Third"]) {
      const created = await createProject(home, randomUUID(), name).expect(201)
      held.push(created.body.data.id as string)
    }
    const key = randomUUID()

    // Free's three active Projects are taken.
    const refused = await createProject(home, key, "Fourth").expect(403)
    expect(refused.body.code).toBe("plan_limit_reached")
    expect(await storedKey(home, key)).toHaveLength(0)

    await write("patch", `/projects/${held[0]}`, home.cookie)
      .send({ archived: true })
      .expect(200)
    const retried = await createProject(home, key, "Fourth").expect(201)
    expect(retried.body.data.name).toBe("Fourth")
    expect(await projectsIn(home)).toBe(4)
    expect(await storedKey(home, key)).toHaveLength(1)
  })
})
