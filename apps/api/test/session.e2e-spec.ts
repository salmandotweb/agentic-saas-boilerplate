import { fixtureDatabase } from "./setup/fixture-database.js"
import { listening } from "./setup/listening.js"
import { randomUUID } from "node:crypto"

import { getQueueToken } from "@nestjs/bullmq"
import type { INestApplication } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"
import {
  BROWSER_MARKER_HEADER,
  BROWSER_MARKER_VALUE,
} from "@acme/shared/constants/app"
import { PLAN } from "@acme/shared/constants/enums"
import { PLAN_FEATURES, PLAN_LIMITS } from "@acme/shared/constants/plans"
import {
  sessionEnvelopeSchema,
  userPreferencesSchema,
} from "@acme/shared/schemas"
import { uuidToId } from "@acme/shared/types/ids"
import { and, eq } from "drizzle-orm"
import request from "supertest"
import type { MockInstance } from "vitest"

import { AppModule } from "../src/app.module.js"
import { configureApp } from "../src/app.setup.js"
import { API_BASE_PATH } from "../src/common/api.constants.js"
import { ProblemDetailsFilter } from "../src/common/problems/problem-details.filter.js"
import type { Env } from "../src/config/env.js"
import type { Database } from "../src/database/database.types.js"
import {
  auditEvents,
  members,
  projects,
  users,
  workspaces,
} from "../src/database/schema/index.js"
import { AuthRepository } from "../src/modules/auth/auth.repository.js"
import type { MailQueue } from "../src/modules/mail/mail.service.js"
import { workspacesConfig } from "../src/modules/workspaces/workspaces.config.js"
import { QUEUES } from "../src/queue/queue.constants.js"
import { mailQueuedTo, spyOnMailQueue, uuidOf } from "./builders.js"

/**
 * Sign-up creates a home, the session envelope and preferences (scopes 01,
 * 02, 06 and 08), against the real PostgreSQL from `DATABASE_URL`: the new
 * User owns a Workspace of their own with one Member and one audit event, in
 * the sign-up's one transaction; `GET /auth/me` carries every Workspace with
 * the plan's limits and features; and the preferences are the User's own.
 * Run with `pnpm --filter api test:e2e`.
 */

const PASSWORD = "correct horse battery staple"

let app: INestApplication
let db: Database
let added: MockInstance<MailQueue["add"]>
let realAdd: MailQueue["add"]
let origin: string

beforeAll(async () => {
  const fixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()

  app = configureApp(fixture.createNestApplication({ logger: false }))
  app.useGlobalFilters(new ProblemDetailsFilter())
  await listening(app)

  db = fixtureDatabase()
  const mailQueue = app.get<MailQueue>(getQueueToken(QUEUES.MAIL))
  realAdd = mailQueue.add.bind(mailQueue)
  added = spyOnMailQueue(app)
  origin = app
    .get<ConfigService<Env, true>>(ConfigService)
    .get("CORS_ORIGIN", { infer: true })
    .split(",")[0]!
    .trim()
})

afterAll(async () => {
  await app?.close()
})

/** A write as `apps/web`'s `api()` sends it. */
function write(
  method: "post" | "patch" | "delete",
  path: string,
  cookie?: string
): request.Test {
  const test = request(app.getHttpServer())
    [method](`${API_BASE_PATH}${path}`)
    .set("Origin", origin)
    .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
  return cookie ? test.set("Cookie", cookie) : test
}

function me(cookie: string): request.Test {
  return request(app.getHttpServer())
    .get(`${API_BASE_PATH}/auth/me`)
    .set("Cookie", cookie)
}

async function signUp(name = "Ada Lovelace") {
  const email = `e2e-${randomUUID()}@example.com`
  const response = await write("post", "/auth/register")
    .send({ email, password: PASSWORD, name })
    .expect(201)
  const cookie = (response.headers["set-cookie"] as unknown as string[])
    .find((line) => line.startsWith("acme_session="))!
    .split(";")[0]!
  return {
    email,
    cookie,
    userId: uuidOf(response.body.data.user.id as string),
  }
}

describe("sign-up creates a home", () => {
  it("lands the User in a Workspace of their own, as its one Member and owner", async () => {
    const { cookie, userId } = await signUp("Ada Lovelace")

    const envelope = sessionEnvelopeSchema.parse(
      (await me(cookie).expect(200)).body.data
    )
    expect(envelope.workspaces).toHaveLength(1)
    const [home] = envelope.workspaces
    expect(home).toMatchObject({
      name: "Ada's workspace",
      slug: expect.stringMatching(/^adas-workspace/),
      role: "owner",
      plan: "free",
    })

    const workspaceId = uuidOf(home!.id)
    const [workspace] = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
    expect(workspace!.ownerId).toBe(userId)
    expect(
      await db
        .select()
        .from(members)
        .where(eq(members.workspaceId, workspaceId))
    ).toEqual([expect.objectContaining({ userId, role: "owner" })])
    // Nothing is seeded into it: the onboarding card's first Project is the
    // User's to make.
    expect(
      await db
        .select()
        .from(projects)
        .where(eq(projects.workspaceId, workspaceId))
    ).toEqual([])
    expect(
      await db
        .select({ event: auditEvents.event, actorId: auditEvents.actorId })
        .from(auditEvents)
        .where(eq(auditEvents.workspaceId, workspaceId))
    ).toEqual([{ event: "member.joined", actorId: userId }])
  })

  it("leaves no User, no Workspace and no mail when the last write fails", async () => {
    const email = `e2e-${randomUUID()}@example.com`
    // The verification token is the transaction's last insert, so everything
    // before it has been written when it fails.
    const failing = vi
      .spyOn(AuthRepository.prototype, "insertAuthToken")
      .mockRejectedValueOnce(new Error("the last insert fails"))
    try {
      await write("post", "/auth/register")
        .send({ email, password: PASSWORD, name: "Rollback Tester" })
        .expect(500)
    } finally {
      failing.mockRestore()
    }

    const account = await db.select().from(users).where(eq(users.email, email))
    expect(account).toHaveLength(0)
    const orphan = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.name, "Rollback's workspace"))
    expect(orphan).toHaveLength(0)
    expect(mailQueuedTo(added, email)).toHaveLength(0)
  })

  it("queues the verification mail only once the sign-up has committed", async () => {
    // The spy looks from the test's own connection, which sees only committed
    // rows: a mail queued inside the transaction would find no User.
    const email = `e2e-${randomUUID()}@example.com`
    let committedWhenQueued: number | null = null
    added.mockImplementationOnce(async (name, mail, options) => {
      const rows = await db
        .select()
        .from(users)
        .where(eq(users.email, mail.to[0]!))
      committedWhenQueued = rows.length
      return realAdd(name, mail, options)
    })
    await write("post", "/auth/register")
      .send({ email, password: PASSWORD, name: "Order Tester" })
      .expect(201)
    expect(committedWhenQueued).toBe(1)
  })

  it("gives simultaneous sign-ups with one first name a Workspace each", async () => {
    // A first name no earlier run used, so every sign-up races for its slug.
    const first = `Race${randomUUID().slice(0, 8)}`
    const signUps = await Promise.all(
      Array.from({ length: 6 }, () => signUp(`${first} Tester`))
    )
    const slugs = await Promise.all(
      signUps.map(
        async ({ cookie }) =>
          (await me(cookie).expect(200)).body.data.workspaces[0].slug as string
      )
    )
    expect(new Set(slugs).size).toBe(6)
  })

  it("makes a further Workspace from POST /workspaces the same way", async () => {
    const { cookie, userId } = await signUp()
    const created = await write("post", "/workspaces", cookie)
      .send({ name: "Second home" })
      .expect(201)
    const workspaceId = uuidOf(created.body.data.id)

    expect(created.body.data).toMatchObject({
      name: "Second home",
      slug: expect.stringMatching(/^second-home/),
      plan: "free",
      owner_id: uuidToId(userId, "usr"),
    })
    expect(
      await db
        .select({ role: members.role })
        .from(members)
        .where(
          and(eq(members.workspaceId, workspaceId), eq(members.userId, userId))
        )
    ).toEqual([{ role: "owner" }])
    expect(
      await db
        .select({ event: auditEvents.event })
        .from(auditEvents)
        .where(eq(auditEvents.workspaceId, workspaceId))
    ).toEqual([{ event: "member.joined" }])

    const envelope = (await me(cookie).expect(200)).body.data
    expect(envelope.workspaces.map((w: { name: string }) => w.name)).toEqual([
      "Ada's workspace",
      "Second home",
    ])
  })
})

describe("POST /workspaces past maxWorkspacesPerOwner", () => {
  const max = workspacesConfig.maxWorkspacesPerOwner

  function create(cookie: string, name: string): request.Test {
    return write("post", "/workspaces", cookie).send({ name })
  }

  /** Creates Workspaces until the account owns `count`, its home included. */
  async function ownUpTo(cookie: string, count: number): Promise<string[]> {
    const ids: string[] = []
    for (let owned = 1; owned < count; owned += 1) {
      const created = await create(cookie, `Home ${owned + 1}`).expect(201)
      ids.push(created.body.data.id as string)
    }
    return ids
  }

  async function ownedBy(userId: string) {
    return db.select().from(workspaces).where(eq(workspaces.ownerId, userId))
  }

  it("refuses the account a further Workspace with 409 once it owns the maximum, and writes none of it", async () => {
    const { cookie, userId } = await signUp()
    const created = await ownUpTo(cookie, max)
    expect(await ownedBy(userId)).toHaveLength(max)

    const name = `One too many ${randomUUID()}`
    const refused = await create(cookie, name).expect(409)
    expect(refused.body).toMatchObject({
      code: "conflict",
      detail: `You already own ${max} workspaces. Delete one, or transfer it to another member, before creating another.`,
    })
    expect(
      await db.select().from(workspaces).where(eq(workspaces.name, name))
    ).toHaveLength(0)
    expect(await ownedBy(userId)).toHaveLength(max)

    // Deleting one frees its place.
    await write("delete", `/workspaces/${created.at(-1)!}`, cookie).expect(204)
    await create(cookie, name).expect(201)
    expect(await ownedBy(userId)).toHaveLength(max)
  })

  it("counts only the Workspaces the account owns, not those it is a Member of", async () => {
    const other = await signUp("Olu Owner")
    const { cookie, userId } = await signUp()
    await ownUpTo(cookie, max - 1)
    const [othersHome] = (await me(other.cookie).expect(200)).body.data
      .workspaces
    await db.insert(members).values({
      workspaceId: uuidOf(othersHome.id),
      userId,
      role: "member",
    })

    // A Member of one more than it owns, and room for one more of its own.
    await create(cookie, "The last one").expect(201)
    await create(cookie, "One too many").expect(409)
    expect(await ownedBy(userId)).toHaveLength(max)
  })

  it("gives the last one to one of two creates racing for it", async () => {
    const { cookie, userId } = await signUp()
    await ownUpTo(cookie, max - 1)

    const raced = await Promise.all([
      create(cookie, "Racer one"),
      create(cookie, "Racer two"),
    ])
    expect(raced.map((response) => response.status).sort()).toEqual([201, 409])
    expect(await ownedBy(userId)).toHaveLength(max)
  })
})

describe("the session envelope", () => {
  it.each([...PLAN])(
    "carries the %s plan's limits and features, equal to the constants",
    async (plan) => {
      const { cookie } = await signUp()
      const [home] = (await me(cookie).expect(200)).body.data.workspaces
      await db
        .update(workspaces)
        .set({ plan })
        .where(eq(workspaces.id, uuidOf(home.id)))

      const [after] = (await me(cookie).expect(200)).body.data.workspaces
      expect(after.plan).toBe(plan)
      expect(after.limits).toStrictEqual(PLAN_LIMITS[plan])
      expect(after.features).toStrictEqual([...PLAN_FEATURES[plan]])
    }
  )

  it("lists every Workspace the User belongs to, with their role in each", async () => {
    const owner = await signUp("Olu Owner")
    const colleague = await signUp("Mae Member")
    const ownersHome = (await me(owner.cookie).expect(200)).body.data
      .workspaces[0]
    await db.insert(members).values({
      workspaceId: uuidOf(ownersHome.id),
      userId: colleague.userId,
      role: "member",
    })

    const envelope = sessionEnvelopeSchema.parse(
      (await me(colleague.cookie).expect(200)).body.data
    )
    expect(
      envelope.workspaces.map(({ name, role }) => ({ name, role }))
    ).toEqual([
      { name: "Olu's workspace", role: "member" },
      { name: "Mae's workspace", role: "owner" },
    ])
  })

  it("shows Free's limits for a plan it does not know, rather than failing", async () => {
    const { cookie } = await signUp()
    const [home] = (await me(cookie).expect(200)).body.data.workspaces
    await db
      .update(workspaces)
      .set({ plan: "starter" })
      .where(eq(workspaces.id, uuidOf(home.id)))

    const [after] = (await me(cookie).expect(200)).body.data.workspaces
    expect(after.plan).toBe("free")
    expect(after.limits).toStrictEqual(PLAN_LIMITS.free)
    expect(after.features).toStrictEqual([...PLAN_FEATURES.free])
  })

  it("reports the email verification flag", async () => {
    const { cookie, userId } = await signUp()
    expect(
      (await me(cookie).expect(200)).body.data.user.email_verified_at
    ).toBeNull()
    await db
      .update(users)
      .set({ emailVerifiedAt: new Date() })
      .where(eq(users.id, userId))
    expect(
      (await me(cookie).expect(200)).body.data.user.email_verified_at
    ).toEqual(expect.any(String))
  })
})

describe("PATCH /auth/me/preferences", () => {
  it("starts from the defaults and writes only what it is given", async () => {
    const { cookie } = await signUp()
    const defaults = (await me(cookie).expect(200)).body.data.preferences
    expect(defaults).toEqual({
      theme: "system",
      timezone: null,
      sidebar_collapsed: false,
      last_workspace_id: null,
      onboarding_dismissed_at: null,
    })

    const patch = async (body: object) =>
      userPreferencesSchema.parse(
        (
          await write("patch", "/auth/me/preferences", cookie)
            .send(body)
            .expect(200)
        ).body.data
      )

    expect(await patch({ theme: "dark", timezone: "Europe/Berlin" })).toEqual({
      ...defaults,
      theme: "dark",
      timezone: "Europe/Berlin",
    })

    const home = (await me(cookie).expect(200)).body.data.workspaces[0].id
    const dismissedAt = "2026-09-23T08:00:00.000Z"
    expect(
      await patch({
        sidebar_collapsed: true,
        last_workspace_id: home,
        onboarding_dismissed_at: dismissedAt,
      })
    ).toEqual({
      theme: "dark",
      timezone: "Europe/Berlin",
      sidebar_collapsed: true,
      last_workspace_id: home,
      onboarding_dismissed_at: dismissedAt,
    })

    // Null clears each nullable field; the rest stays as it was.
    await patch({
      timezone: null,
      last_workspace_id: null,
      onboarding_dismissed_at: null,
    })
    expect((await me(cookie).expect(200)).body.data.preferences).toEqual({
      theme: "dark",
      timezone: null,
      sidebar_collapsed: true,
      last_workspace_id: null,
      onboarding_dismissed_at: null,
    })
  })

  it("carries the theme and the collapsed rail to the account's next browser", async () => {
    // Scope 08's "Rail, collapse, persistence" and "Theme with system,
    // light and dark" rows: the shell writes both here, and a browser that
    // signs in afterwards reads them from its own envelope.
    const { email, cookie } = await signUp()
    await write("patch", "/auth/me/preferences", cookie)
      .send({ theme: "dark", sidebar_collapsed: true })
      .expect(200)

    const secondBrowser = await write("post", "/auth/login")
      .send({ email, password: PASSWORD })
      .expect(200)
    const second = (secondBrowser.headers["set-cookie"] as unknown as string[])
      .find((line) => line.startsWith("acme_session="))!
      .split(";")[0]!
    expect(second).not.toBe(cookie)

    const preferences = (await me(second).expect(200)).body.data.preferences
    expect(preferences).toMatchObject({
      theme: "dark",
      sidebar_collapsed: true,
    })

    // And back again from the second browser, which the first then reads.
    await write("patch", "/auth/me/preferences", second)
      .send({ theme: "light", sidebar_collapsed: false })
      .expect(200)
    expect((await me(cookie).expect(200)).body.data.preferences).toMatchObject({
      theme: "light",
      sidebar_collapsed: false,
    })
  })

  it("keeps each User's preferences to themselves", async () => {
    const first = await signUp()
    const second = await signUp()
    await write("patch", "/auth/me/preferences", first.cookie)
      .send({ theme: "dark" })
      .expect(200)
    expect(
      (await me(second.cookie).expect(200)).body.data.preferences.theme
    ).toBe("system")
  })

  it("refuses a made-up time zone and a field it does not know", async () => {
    const { cookie } = await signUp()
    for (const body of [
      { timezone: "Mars/Olympus" },
      { language: "de" },
      { last_workspace_id: "not-a-workspace" },
    ]) {
      const refused = await write("patch", "/auth/me/preferences", cookie)
        .send(body)
        .expect(422)
      expect(refused.body.code).toBe("validation_failed")
    }
  })

  it("needs a session and the CSRF pair", async () => {
    await write("patch", "/auth/me/preferences")
      .send({ theme: "dark" })
      .expect(401)

    const { cookie } = await signUp()
    await request(app.getHttpServer())
      .patch(`${API_BASE_PATH}/auth/me/preferences`)
      .set("Cookie", cookie)
      .set("Origin", origin)
      .send({ theme: "dark" })
      .expect(403)
  })
})
