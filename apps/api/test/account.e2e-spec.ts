import { fixtureDatabase } from "./setup/fixture-database.js"
import { randomUUID } from "node:crypto"

import type { INestApplication } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"
import {
  BROWSER_MARKER_HEADER,
  BROWSER_MARKER_VALUE,
} from "@acme/shared/constants/app"
import { sessionEnvelopeSchema, userSchema } from "@acme/shared/schemas"
import { and, eq, isNull } from "drizzle-orm"
import request from "supertest"

import { AppModule } from "../src/app.module.js"
import { configureApp } from "../src/app.setup.js"
import { API_BASE_PATH } from "../src/common/api.constants.js"
import { ProblemDetailsFilter } from "../src/common/problems/problem-details.filter.js"
import type { Env } from "../src/config/env.js"
import type { Database } from "../src/database/database.types.js"
import {
  auditEvents,
  loginAttempts,
  members,
  sessions,
  userPreferences,
  users,
} from "../src/database/schema/index.js"
import { authConfig } from "../src/modules/auth/auth.config.js"
import { uuidOf } from "./builders.js"

/**
 * Account settings and deletion (scope 01, the "Account settings and
 * deletion" row) over HTTP, against the real PostgreSQL from `DATABASE_URL`.
 * The resolution of a deleted account's name through a Project's
 * `created_by` and an audit event's `actor_id` is the integration test
 * beside it, `account-deletion.int-spec.ts`. Run with
 * `pnpm --filter api test:e2e`.
 */

const PASSWORD = "correct horse battery staple"
const NEW_PASSWORD = "a brand new passphrase"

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

function cookieOf(response: request.Response): string {
  const line = (response.headers["set-cookie"] as unknown as string[]).find(
    (entry) => entry.startsWith("acme_session=")
  )
  if (!line) throw new Error("The response set no session cookie")
  return line.split(";")[0]!
}

function lastCookieLine(response: request.Response): string | undefined {
  const header = response.headers["set-cookie"] as unknown as
    string[] | undefined
  return (header ?? [])
    .filter((line) => line.startsWith("acme_session="))
    .at(-1)
}

async function signUp(name = "Ada Lovelace") {
  const email = `e2e-${randomUUID()}@example.com`
  const response = await write("post", "/auth/register")
    .send({ email, password: PASSWORD, name })
    .expect(201)
  return {
    email,
    cookie: cookieOf(response),
    userId: uuidOf(response.body.data.user.id as string),
  }
}

function signIn(email: string, password = PASSWORD) {
  return write("post", "/auth/login").send({ email, password })
}

/** The `ws_` id of the Workspace sign-up made the account the owner of. */
async function homeOf(cookie: string): Promise<string> {
  const envelope = sessionEnvelopeSchema.parse((await me(cookie)).body.data)
  const home = envelope.workspaces.find(
    (workspace) => workspace.role === "owner"
  )
  if (!home) throw new Error("The account owns no Workspace")
  return home.id
}

describe("PATCH /auth/me, the profile", () => {
  it("persists a name, avatar, time zone and theme, and GET /auth/me returns them", async () => {
    const { cookie } = await signUp()

    const saved = await write("patch", "/auth/me", cookie)
      .send({
        name: "Ada King",
        avatar_url: "https://images.example.com/ada.png",
      })
      .expect(200)
    expect(userSchema.parse(saved.body.data)).toMatchObject({
      name: "Ada King",
      avatar_url: "https://images.example.com/ada.png",
    })
    await write("patch", "/auth/me/preferences", cookie)
      .send({ timezone: "Europe/London", theme: "dark" })
      .expect(200)

    const envelope = sessionEnvelopeSchema.parse(
      (await me(cookie).expect(200)).body.data
    )
    expect(envelope.user).toMatchObject({
      name: "Ada King",
      avatar_url: "https://images.example.com/ada.png",
    })
    expect(envelope.preferences).toMatchObject({
      timezone: "Europe/London",
      theme: "dark",
    })

    // Null clears the avatar; the name stays.
    await write("patch", "/auth/me", cookie)
      .send({ avatar_url: null })
      .expect(200)
    expect((await me(cookie)).body.data.user).toMatchObject({
      name: "Ada King",
      avatar_url: null,
    })
  })

  it("refuses an avatar that is not https, an empty name and a field it never changes", async () => {
    const { cookie, email } = await signUp()
    for (const [body, path] of [
      [{ avatar_url: "http://images.example.com/ada.png" }, "avatar_url"],
      [{ name: "   " }, "name"],
    ] as const) {
      const refused = await write("patch", "/auth/me", cookie)
        .send(body)
        .expect(422)
      expect(refused.body.errors[0]).toMatchObject({ path })
    }
    await write("patch", "/auth/me", cookie)
      .send({ email: "someone-else@example.com" })
      .expect(422)
    expect((await me(cookie)).body.data.user.email).toBe(email)
  })

  it("needs a session and the CSRF pair", async () => {
    await write("patch", "/auth/me").send({ name: "Nobody" }).expect(401)
    const { cookie } = await signUp()
    await request(app.getHttpServer())
      .patch(`${API_BASE_PATH}/auth/me`)
      .set("Cookie", cookie)
      .set("Origin", origin)
      .send({ name: "Forged" })
      .expect(403)
  })
})

describe("PATCH /auth/me, the password", () => {
  it("needs the current password, and changing it ends every other session", async () => {
    const { email, cookie } = await signUp()
    const other = cookieOf(await signIn(email).expect(200))

    // A new one alone, or with a wrong current one, changes nothing.
    const missing = await write("patch", "/auth/me", cookie)
      .send({ password: NEW_PASSWORD })
      .expect(422)
    expect(missing.body.errors[0]).toMatchObject({ path: "current_password" })
    const wrong = await write("patch", "/auth/me", cookie)
      .send({ password: NEW_PASSWORD, current_password: "not it at all" })
      .expect(422)
    expect(wrong.body.errors[0]).toMatchObject({
      path: "current_password",
      code: "incorrect",
    })
    await me(other).expect(200)

    const changed = await write("patch", "/auth/me", cookie)
      .send({ password: NEW_PASSWORD, current_password: PASSWORD })
      .expect(200)
    expect(changed.body.data.email).toBe(email)

    await me(cookie).expect(200)
    await me(other).expect(401)
    await signIn(email, PASSWORD).expect(401)
    await signIn(email, NEW_PASSWORD).expect(200)
  })

  it("refuses a weak new password on its field and leaves the old one working", async () => {
    const { email, cookie } = await signUp()
    const weak = await write("patch", "/auth/me", cookie)
      .send({ password: "short", current_password: PASSWORD })
      .expect(422)
    expect(weak.body.errors[0]).toMatchObject({
      path: "password",
      code: "too_short",
    })
    await signIn(email, PASSWORD).expect(200)
  })

  it("refuses the whole patch when the current password is wrong", async () => {
    const { cookie } = await signUp()
    await write("patch", "/auth/me", cookie)
      .send({
        name: "Changed Anyway",
        password: NEW_PASSWORD,
        current_password: "not it at all",
      })
      .expect(422)
    expect((await me(cookie)).body.data.user.name).toBe("Ada Lovelace")
  })

  it("counts a wrong current password as a failed sign-in for the address", async () => {
    const { email, cookie } = await signUp()
    for (let i = 0; i < authConfig.loginAttempts.limit; i += 1) {
      await write("patch", "/auth/me", cookie)
        .send({ password: NEW_PASSWORD, current_password: `wrong ${i}` })
        .expect(422)
    }
    const locked = await write("patch", "/auth/me", cookie)
      .send({ password: NEW_PASSWORD, current_password: PASSWORD })
      .expect(429)
    expect(locked.body.code).toBe("rate_limited")
    await signIn(email, PASSWORD).expect(429)
    // A name change asks for no password and is not held back.
    await write("patch", "/auth/me", cookie)
      .send({ name: "Still Ada" })
      .expect(200)
  })
})

describe("DELETE /auth/me", () => {
  it("is 409 while the account owns a Workspace, naming it, and deletes nothing", async () => {
    const { cookie, userId } = await signUp("Olu Owner")

    const refused = await write("delete", "/auth/me", cookie).expect(409)
    expect(refused.body.code).toBe("conflict")
    expect(refused.body.detail).toContain("Olu's workspace")

    await me(cookie).expect(200)
    const [row] = await db.select().from(users).where(eq(users.id, userId))
    expect(row!.deletedAt).toBeNull()
  })

  it("leaves every Workspace, ends every session, scrubs the row and frees the address", async () => {
    const owner = await signUp("Olu Owner")
    const leaver = await signUp("Grace Hopper")
    const extra = cookieOf(await signIn(leaver.email).expect(200))
    const teamId = uuidOf(await homeOf(owner.cookie))
    await db.insert(members).values({
      workspaceId: teamId,
      userId: leaver.userId,
      role: "member",
    })
    await db
      .update(users)
      .set({ avatarUrl: "https://images.example.com/grace.png" })
      .where(eq(users.id, leaver.userId))
    await write("patch", "/auth/me/preferences", leaver.cookie)
      .send({ theme: "dark", timezone: "Europe/Lisbon" })
      .expect(200)

    // The account's own home is in the way until it is deleted.
    const home = await homeOf(leaver.cookie)
    await write("delete", `/workspaces/${home}`, leaver.cookie).expect(204)

    const deleted = await write("delete", "/auth/me", leaver.cookie).expect(204)
    expect(lastCookieLine(deleted)).toMatch(/Expires=Thu, 01 Jan 1970/)

    // Every session ended; the address signs in as no account does.
    await me(leaver.cookie).expect(401)
    await me(extra).expect(401)
    const live = await db
      .select()
      .from(sessions)
      .where(
        and(eq(sessions.userId, leaver.userId), isNull(sessions.revokedAt))
      )
    expect(live).toHaveLength(0)
    await signIn(leaver.email).expect(401)

    // The row stays, scrubbed, with its name.
    const [row] = await db
      .select()
      .from(users)
      .where(eq(users.id, leaver.userId))
    expect(row).toMatchObject({
      name: "Grace Hopper",
      email: `deleted-${leaver.userId}@deleted.invalid`,
      avatarUrl: null,
      passwordHash: null,
    })
    expect(row!.deletedAt).toBeInstanceOf(Date)

    // What the account had saved about itself goes with it.
    const saved = await db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, leaver.userId))
    expect(saved).toHaveLength(0)

    // Gone from the team, with the audit log saying so.
    const listed = await request(app.getHttpServer())
      .get(`${API_BASE_PATH}/workspaces/${await homeOf(owner.cookie)}/members`)
      .set("Cookie", owner.cookie)
      .expect(200)
    expect(
      (listed.body.data as { user_id: string }[]).map((member) =>
        uuidOf(member.user_id)
      )
    ).toEqual([owner.userId])
    const removed = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.workspaceId, teamId),
          eq(auditEvents.event, "member.removed")
        )
      )
    expect(removed).toEqual([
      expect.objectContaining({
        actorType: "user",
        actorId: leaver.userId,
        payload: { user_id: leaver.userId, role: "member" },
      }),
    ])

    // The address may sign up again, as a new account.
    const again = await write("post", "/auth/register")
      .send({ email: leaver.email, password: PASSWORD, name: "Grace Again" })
      .expect(201)
    expect(uuidOf(again.body.data.user.id as string)).not.toBe(leaver.userId)
  })

  it("keeps the lockout's failures on the address, not on the account", async () => {
    const { email, cookie } = await signUp()
    await signIn(email, "not the password at all").expect(401)
    const home = await homeOf(cookie)
    await write("delete", `/workspaces/${home}`, cookie).expect(204)
    await write("delete", "/auth/me", cookie).expect(204)
    const held = await db
      .select()
      .from(loginAttempts)
      .where(eq(loginAttempts.email, email))
    expect(held).toHaveLength(1)
  })

  it("needs a session and the CSRF pair", async () => {
    await write("delete", "/auth/me").expect(401)
    const { cookie } = await signUp()
    await request(app.getHttpServer())
      .delete(`${API_BASE_PATH}/auth/me`)
      .set("Cookie", cookie)
      .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
      .expect(403)
  })
})
