import { randomUUID } from "node:crypto"

import type { INestApplication } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"
import {
  BROWSER_MARKER_HEADER,
  BROWSER_MARKER_VALUE,
} from "@acme/shared/constants/app"
import { newId } from "@acme/shared/types/ids"
import { eq } from "drizzle-orm"
import request from "supertest"
import type { MockInstance } from "vitest"

import { AppModule } from "../src/app.module.js"
import { configureApp } from "../src/app.setup.js"
import { API_BASE_PATH } from "../src/common/api.constants.js"
import { ProblemDetailsFilter } from "../src/common/problems/problem-details.filter.js"
import type { Env } from "../src/config/env.js"
import type { Database } from "../src/database/database.types.js"
import { authTokens } from "../src/database/schema/index.js"
import { authConfig } from "../src/modules/auth/auth.config.js"
import { hashSecret } from "../src/modules/auth/core/session-token.js"
import type { MailQueue } from "../src/modules/mail/mail.service.js"
import { buildOpenApiDocument } from "../src/swagger.js"
import { mailQueuedTo, spyOnMailQueue, uuidOf } from "./builders.js"
import { fixtureDatabase } from "./setup/fixture-database.js"
import { listening } from "./setup/listening.js"

/**
 * Verification, reset, the CSRF pair and where a bearer credential reaches
 * (scope 01; architecture 02 § Sessions and § Service tokens), against the
 * real PostgreSQL from `DATABASE_URL`. Mail is observed, not replaced: the
 * spy on the `mail` queue's `add` sees each job as it is stored, and reads
 * the token the emailed link would carry.
 *
 * Run it with `pnpm --filter api test:e2e` after `pnpm db:up`
 * (its global setup migrates a database per worker).
 */

const PASSWORD = "correct horse battery staple"
const NEW_PASSWORD = "a brand new passphrase"

let app: INestApplication
let db: Database
let added: MockInstance<MailQueue["add"]>
let origin: string

beforeAll(async () => {
  const fixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()

  app = configureApp(fixture.createNestApplication({ logger: false }))
  app.useGlobalFilters(new ProblemDetailsFilter())
  await listening(app)

  db = fixtureDatabase()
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

function server() {
  return app.getHttpServer()
}

function freshEmail(): string {
  return `e2e-${randomUUID()}@example.com`
}

/**
 * A `POST` as `apps/web`'s `api()` sends it: an allowed `Origin` and the
 * browser marker, which every write needs, signed in or not.
 */
function post(path: string, cookie?: string): request.Test {
  const test = request(server())
    .post(`${API_BASE_PATH}${path}`)
    .set("Origin", origin)
    .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
  return cookie ? test.set("Cookie", cookie) : test
}

function me(cookie: string): request.Test {
  return request(server()).get(`${API_BASE_PATH}/auth/me`).set("Cookie", cookie)
}

function sessionCookie(response: request.Response): string {
  const header = response.headers["set-cookie"] as unknown as
    string[] | undefined
  const cookie = header?.find((line) => line.startsWith("acme_session="))
  if (!cookie) throw new Error("The response set no session cookie")
  return cookie.split(";")[0]!
}

/** The token in the last mail of `template` queued to `email`. */
function tokenMailedTo(email: string, template: string): string {
  const token = mailQueuedTo(added, email, template).at(-1)?.props["token"]
  if (typeof token !== "string") {
    throw new Error(`No ${template} was queued to ${email}`)
  }
  return token
}

function mailsTo(email: string, template: string): number {
  return mailQueuedTo(added, email, template).length
}

async function register(email = freshEmail()) {
  const response = await post("/auth/register")
    .send({ email, password: PASSWORD, name: "Ada Tester" })
    .expect(201)
  return { email, cookie: sessionCookie(response), response }
}

/** Asks for a reset and returns the token the mail carries. */
async function resetLinkFor(email: string): Promise<string> {
  const before = mailsTo(email, "password-reset")
  await post("/auth/reset").send({ email }).expect(202)
  await vi.waitFor(() =>
    expect(mailsTo(email, "password-reset")).toBe(before + 1)
  )
  return tokenMailedTo(email, "password-reset")
}

async function expire(token: string): Promise<void> {
  await db
    .update(authTokens)
    .set({ expiresAt: new Date(Date.now() - 60_000) })
    .where(eq(authTokens.tokenHash, hashSecret(token)))
}

describe("email verification", () => {
  it("returns a session from sign-up and queues exactly one verify-email", async () => {
    const { email, cookie, response } = await register()

    expect(response.body.data.user.email_verified_at).toBeNull()
    expect(mailsTo(email, "verify-email")).toBe(1)
    // Queued, not merely attempted: `add` resolves with the stored job.
    const call = added.mock.calls.findIndex(
      ([, mail]) => mail.to.includes(email) && mail.template === "verify-email"
    )
    await expect(added.mock.results[call]!.value).resolves.toMatchObject({
      id: expect.any(String),
    })

    const account = await me(cookie).expect(200)
    expect(account.body.data.user.email_verified_at).toBeNull()
  })

  it("tells each mail how long its link works, from the token's own lifetime", async () => {
    const { email } = await register()
    await resetLinkFor(email)

    expect(
      mailQueuedTo(added, email, "verify-email").at(-1)?.props
    ).toMatchObject({
      expiresInHours: authConfig.tokenTtlHours.verify_email,
    })
    expect(
      mailQueuedTo(added, email, "password-reset").at(-1)?.props
    ).toMatchObject({
      expiresInHours: authConfig.tokenTtlHours.password_reset,
    })
  })

  it("verifies once from the link, and refuses a second use", async () => {
    const { email, cookie } = await register()
    const token = tokenMailedTo(email, "verify-email")
    expect(mailsTo(email, "welcome")).toBe(0)

    await post("/auth/verify").send({ token }).expect(204)

    const account = await me(cookie).expect(200)
    expect(account.body.data.user.email_verified_at).toEqual(expect.any(String))
    // The first verification queues the one welcome, keyed by the account.
    expect(mailQueuedTo(added, email, "welcome")).toEqual([
      expect.objectContaining({ props: { name: "Ada Tester" } }),
    ])
    const call = added.mock.calls.findIndex(
      ([, mail]) => mail.to.includes(email) && mail.template === "welcome"
    )
    expect(added.mock.calls[call]![2]).toMatchObject({
      jobId: `welcome/${uuidOf(account.body.data.user.id as string)}`,
    })

    const again = await post("/auth/verify").send({ token }).expect(404)
    expect(again.body.code).toBe("not_found")
    expect(mailsTo(email, "welcome")).toBe(1)
  })

  it("refuses an unknown or expired link as 404", async () => {
    await post("/auth/verify")
      .send({ token: "not-a-token-we-issued" })
      .expect(404)

    const { email } = await register()
    const token = tokenMailedTo(email, "verify-email")
    await expire(token)
    await post("/auth/verify").send({ token }).expect(404)
  })

  it("resends one fresh link while unverified, and none once verified", async () => {
    const { email, cookie } = await register()
    const first = tokenMailedTo(email, "verify-email")

    await post("/auth/verify/resend", cookie).expect(202)
    expect(mailsTo(email, "verify-email")).toBe(2)
    const second = tokenMailedTo(email, "verify-email")
    expect(second).not.toBe(first)

    await post("/auth/verify").send({ token: second }).expect(204)
    const verifiedAt = (await me(cookie).expect(200)).body.data.user
      .email_verified_at
    expect(mailsTo(email, "welcome")).toBe(1)

    await post("/auth/verify/resend", cookie).expect(202)
    expect(mailsTo(email, "verify-email")).toBe(2)

    // The sign-up link still works, and does not move the verification time
    // or welcome the address a second time.
    await post("/auth/verify").send({ token: first }).expect(204)
    expect(
      (await me(cookie).expect(200)).body.data.user.email_verified_at
    ).toBe(verifiedAt)
    expect(mailsTo(email, "welcome")).toBe(1)
  })

  it("queues one welcome when two links for the address are spent at once", async () => {
    const { email, cookie } = await register()
    await post("/auth/verify/resend", cookie).expect(202)
    const [first, second] = mailQueuedTo(added, email, "verify-email").map(
      (mail) => mail.props["token"] as string
    )

    await Promise.all([
      post("/auth/verify").send({ token: first }).expect(204),
      post("/auth/verify").send({ token: second }).expect(204),
    ])

    expect(mailsTo(email, "welcome")).toBe(1)
  })

  it("still verifies the address when its welcome cannot be queued", async () => {
    const { email, cookie } = await register()
    const token = tokenMailedTo(email, "verify-email")

    added.mockRejectedValueOnce(new Error("queue down"))
    await post("/auth/verify").send({ token }).expect(204)

    const account = await me(cookie).expect(200)
    expect(account.body.data.user.email_verified_at).toEqual(expect.any(String))
  })

  it("asks for a session to resend", async () => {
    await post("/auth/verify/resend").expect(401)
  })

  it("still signs the account up when the mail cannot be queued", async () => {
    added.mockRejectedValueOnce(new Error("queue down"))
    const { cookie } = await register()
    await me(cookie).expect(200)
  })
})

/**
 * What `/sign-in` and `/sign-up` read: a refusal the form can place under
 * its field, and one refusal for every failed sign-in.
 */
describe("sign-up and sign-in", () => {
  it("refuses a weak sign-up password on its field and creates no account", async () => {
    const email = freshEmail()
    const weak = await post("/auth/register")
      .send({ email, password: "short", name: "Ada Tester" })
      .expect(422)

    expect(weak.body.code).toBe("validation_failed")
    expect(weak.body.errors).toEqual([
      expect.objectContaining({ path: "password", code: "too_short" }),
    ])
    expect(weak.body.detail).toBe(weak.body.errors[0].message)
    expect(weak.headers["set-cookie"]).toBeUndefined()
    await post("/auth/login").send({ email, password: "short" }).expect(401)
  })

  it("answers a wrong password and a missing account with the same 401", async () => {
    const { email } = await register()

    const wrong = await post("/auth/login")
      .send({ email, password: "not the password at all" })
      .expect(401)
    const missing = await post("/auth/login")
      .send({ email: freshEmail(), password: PASSWORD })
      .expect(401)

    expect(wrong.body.code).toBe("unauthenticated")
    expect({ code: missing.body.code, detail: missing.body.detail }).toEqual({
      code: wrong.body.code,
      detail: wrong.body.detail,
    })
    expect(wrong.headers["set-cookie"]).toBeUndefined()
  })
})

describe("password reset", () => {
  it("answers an unknown address exactly as a known one", async () => {
    const { email } = await register()
    const unknown = freshEmail()

    const known = await post("/auth/reset").send({ email }).expect(202)
    const stranger = await post("/auth/reset")
      .send({ email: unknown })
      .expect(202)

    expect(stranger.body).toEqual(known.body)
    await vi.waitFor(() => expect(mailsTo(email, "password-reset")).toBe(1))
    expect(mailsTo(unknown, "password-reset")).toBe(0)
  })

  it("still answers 202 when the mail cannot be queued", async () => {
    const { email } = await register()
    added.mockRejectedValueOnce(new Error("queue down"))
    await post("/auth/reset").send({ email }).expect(202)
    await vi.waitFor(() => expect(mailsTo(email, "password-reset")).toBe(1))
  })

  it("sets the password, ends every session and signs this browser in, once", async () => {
    const { email, cookie: signedUp } = await register()
    // Two more browsers signed in, so "every" is more than the one session
    // sign-up made.
    const elsewhere: string[] = []
    for (let i = 0; i < 2; i += 1) {
      elsewhere.push(
        sessionCookie(
          await post("/auth/login")
            .send({ email, password: PASSWORD })
            .expect(200)
        )
      )
    }
    const before = [signedUp, ...elsewhere]
    for (const cookie of before) await me(cookie).expect(200)
    const token = await resetLinkFor(email)

    const reset = await post("/auth/reset/confirm")
      .send({ token, password: NEW_PASSWORD })
      .expect(200)
    expect(reset.body.data.user.email).toBe(email)
    const after = sessionCookie(reset)

    for (const cookie of before) await me(cookie).expect(401)
    await me(after).expect(200)
    // And the new one is the only session the account has left.
    const sessions = await request(server())
      .get(`${API_BASE_PATH}/auth/sessions`)
      .set("Cookie", after)
      .expect(200)
    expect(sessions.body.data).toHaveLength(1)
    expect(sessions.body.data[0]).toMatchObject({ current: true })

    await post("/auth/login").send({ email, password: PASSWORD }).expect(401)
    await post("/auth/login")
      .send({ email, password: NEW_PASSWORD })
      .expect(200)

    await post("/auth/reset/confirm")
      .send({ token, password: "yet another passphrase" })
      .expect(404)
  })

  it("retires the account's older reset links once one is used", async () => {
    const { email } = await register()
    const older = await resetLinkFor(email)
    const newer = await resetLinkFor(email)

    await post("/auth/reset/confirm")
      .send({ token: newer, password: NEW_PASSWORD })
      .expect(200)
    await post("/auth/reset/confirm")
      .send({ token: older, password: "yet another passphrase" })
      .expect(404)
  })

  it("refuses an expired link as 404", async () => {
    const { email } = await register()
    const token = await resetLinkFor(email)
    await expire(token)

    await post("/auth/reset/confirm")
      .send({ token, password: NEW_PASSWORD })
      .expect(404)
  })

  it("refuses a weak password on its field and leaves the link usable", async () => {
    const { email } = await register()
    const token = await resetLinkFor(email)

    const weak = await post("/auth/reset/confirm")
      .send({ token, password: "short" })
      .expect(422)
    expect(weak.body.code).toBe("validation_failed")
    expect(weak.body.errors[0]).toMatchObject({ path: "password" })

    await post("/auth/reset/confirm")
      .send({ token, password: NEW_PASSWORD })
      .expect(200)
  })
})

describe("a token works only for its own kind", () => {
  it("refuses a verification link as a reset, and leaves it unspent", async () => {
    const { email } = await register()
    const token = tokenMailedTo(email, "verify-email")

    await post("/auth/reset/confirm")
      .send({ token, password: NEW_PASSWORD })
      .expect(404)
    await post("/auth/login").send({ email, password: PASSWORD }).expect(200)

    await post("/auth/verify").send({ token }).expect(204)
  })

  it("refuses a reset link as a verification, and leaves it unspent", async () => {
    const { email } = await register()
    const token = await resetLinkFor(email)

    await post("/auth/verify").send({ token }).expect(404)
    await post("/auth/reset/confirm")
      .send({ token, password: NEW_PASSWORD })
      .expect(200)
  })
})

describe("the CSRF pair", () => {
  it("refuses a cookie-authenticated write without an allowed Origin", async () => {
    const { cookie } = await register()
    for (const sent of [undefined, "https://evil.example"]) {
      const write = request(server())
        .post(`${API_BASE_PATH}/auth/verify/resend`)
        .set("Cookie", cookie)
        .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
      const response = await (sent ? write.set("Origin", sent) : write).expect(
        403
      )
      expect(response.body.code).toBe("forbidden")
    }
  })

  it("refuses a cookie-authenticated write without X-Requested-With: acme-web", async () => {
    const { cookie } = await register()
    const response = await request(server())
      .post(`${API_BASE_PATH}/auth/verify/resend`)
      .set("Cookie", cookie)
      .set("Origin", origin)
      .expect(403)
    expect(response.body.code).toBe("forbidden")
  })

  it("refuses a cross-site sign-in, so a form cannot plant a session", async () => {
    const { email } = await register()
    const response = await request(server())
      .post(`${API_BASE_PATH}/auth/login`)
      .type("form")
      .send({ email, password: PASSWORD })
      .expect(403)
    expect(response.body.code).toBe("forbidden")
    expect(response.headers["set-cookie"]).toBeUndefined()
  })
})

/**
 * A bearer credential is a Workspace service token and nothing else (scope
 * 05): a route that does not declare a token scope refuses any `Authorization`
 * header — a live session's own secret included — before it reads anything,
 * and the published contract offers the token scheme only on the routes that
 * take one.
 */
describe("a bearer credential on a session-only route", () => {
  function bearerOf(cookie: string): string {
    return `Bearer ${cookie.slice(cookie.indexOf("=") + 1)}`
  }

  it("is refused, a live session secret included, and the session still works", async () => {
    const { cookie } = await register()
    const bearer = bearerOf(cookie)
    const workspace = (await me(cookie).expect(200)).body.data.workspaces[0]
      .id as string

    const reads = [
      "/auth/me",
      "/auth/sessions",
      `/workspaces/${workspace}/members`,
    ]
    for (const path of reads) {
      const refused = await request(server())
        .get(`${API_BASE_PATH}${path}`)
        .set("Authorization", bearer)
        .expect(403)
      expect(refused.body.code, path).toBe("forbidden")
    }

    // Writes with the CSRF pair, so the credential is all they lack —
    // deleting a Project among them, refused before anything reads it.
    const writes: [string, object][] = [
      ["/auth/verify/resend", {}],
      [
        `/workspaces/${workspace}/members`,
        { email: freshEmail(), role: "viewer" },
      ],
    ]
    for (const [path, body] of writes) {
      const refused = await post(path)
        .set("Authorization", bearer)
        .send(body)
        .expect(403)
      expect(refused.body.code, path).toBe("forbidden")
      expect(refused.headers["set-cookie"]).toBeUndefined()
    }
    const deleted = await request(server())
      .delete(`${API_BASE_PATH}/projects/${newId("proj")}`)
      .set("Origin", origin)
      .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
      .set("Authorization", bearer)
      .expect(403)
    expect(deleted.body.code).toBe("forbidden")

    // The same secret as the cookie it is still works.
    await me(cookie).expect(200)
  })

  it("is documented only on the routes that declare a token scope", () => {
    const document = buildOpenApiDocument(app)
    expect(
      Object.values(document.components?.securitySchemes ?? {})
    ).toContainEqual(expect.objectContaining({ type: "apiKey", in: "cookie" }))
    expect(document.components?.securitySchemes?.serviceToken).toMatchObject({
      type: "http",
      scheme: "bearer",
    })
    const project = document.paths["/projects/{projectId}"]
    const collection = document.paths["/workspaces/{workspaceId}/projects"]
    for (const operation of [project?.get, project?.patch, collection?.get]) {
      expect(operation?.security).toContainEqual({ serviceToken: [] })
    }
    for (const operation of [
      project?.delete,
      document.paths["/workspaces/{workspaceId}/members"]?.post,
      document.paths["/auth/me"]?.get,
    ]) {
      expect(operation?.security ?? []).not.toContainEqual({
        serviceToken: [],
      })
    }
  })
})
