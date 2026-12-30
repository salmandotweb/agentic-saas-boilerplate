import { fixtureDatabase } from "./setup/fixture-database.js"
import { listening } from "./setup/listening.js"
import { randomUUID } from "node:crypto"

import type { INestApplication } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"
import {
  BROWSER_MARKER_HEADER,
  BROWSER_MARKER_VALUE,
} from "@acme/shared/constants/app"
import { accountSessionSchema } from "@acme/shared/schemas"
import { newId, uuidToId } from "@acme/shared/types/ids"
import { and, eq, isNull } from "drizzle-orm"
import request from "supertest"

import { AppModule } from "../src/app.module.js"
import { configureApp } from "../src/app.setup.js"
import { API_BASE_PATH } from "../src/common/api.constants.js"
import { ProblemDetailsFilter } from "../src/common/problems/problem-details.filter.js"
import type { Env } from "../src/config/env.js"
import type { Database } from "../src/database/database.types.js"
import { loginAttempts, sessions } from "../src/database/schema/index.js"
import { authConfig } from "../src/modules/auth/auth.config.js"
import { hashSecret } from "../src/modules/auth/core/session-token.js"
import { uuidOf } from "./builders.js"

/**
 * Sessions and the sign-in lockout (scope 01, the "Sliding sessions,
 * session list, revocation" and "Sign-in lockout" rows), against the real
 * PostgreSQL from `DATABASE_URL`. Run with `pnpm --filter api test:e2e`.
 */

const PASSWORD = "correct horse battery staple"
const WRONG = "not the password at all"
const FIREFOX =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.6; rv:131.0) Gecko/20100101 Firefox/131.0"
const CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36"
const DAY_MS = 86_400_000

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

/** A write as `apps/web`'s `api()` sends it: an allowed Origin and the marker. */
function write(
  method: "post" | "delete",
  path: string,
  cookie?: string
): request.Test {
  const test = request(server())
    [method](`${API_BASE_PATH}${path}`)
    .set("Origin", origin)
    .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
  return cookie ? test.set("Cookie", cookie) : test
}

function get(path: string, cookie: string): request.Test {
  return request(server()).get(`${API_BASE_PATH}${path}`).set("Cookie", cookie)
}

/** Every `Set-Cookie` line for the session cookie, in the order sent. */
function sessionCookieLines(response: request.Response): string[] {
  const header = response.headers["set-cookie"] as unknown as
    string[] | undefined
  return (header ?? []).filter((line) => line.startsWith("acme_session="))
}

/** The `name=value` pair a browser would send back. */
function cookieOf(response: request.Response): string {
  const [line] = sessionCookieLines(response)
  if (!line) throw new Error("The response set no session cookie")
  return line.split(";")[0]!
}

/** What the browser is left holding: the last line for the cookie wins. */
function clearsCookie(response: request.Response): boolean {
  const last = sessionCookieLines(response).at(-1)
  return last !== undefined && /Expires=Thu, 01 Jan 1970/.test(last)
}

async function signUp(userAgent = FIREFOX) {
  const email = `e2e-${randomUUID()}@example.com`
  const response = await write("post", "/auth/register")
    .set("User-Agent", userAgent)
    .send({ email, password: PASSWORD, name: "Ada Lovelace" })
    .expect(201)
  return {
    email,
    cookie: cookieOf(response),
    userId: uuidOf(response.body.data.user.id as string),
  }
}

function signIn(email: string, password = PASSWORD, userAgent = CHROME) {
  return write("post", "/auth/login")
    .set("User-Agent", userAgent)
    .send({ email, password })
}

async function signedIn(email: string, userAgent = CHROME): Promise<string> {
  return cookieOf(await signIn(email, PASSWORD, userAgent).expect(200))
}

/** The `sessions` row behind a cookie. */
async function rowOf(cookie: string) {
  const secret = cookie.slice(cookie.indexOf("=") + 1)
  const [row] = await db
    .select()
    .from(sessions)
    .where(eq(sessions.secretHash, hashSecret(secret)))
  if (!row) throw new Error("No session row for that cookie")
  return row
}

async function sessionIdOf(cookie: string): Promise<string> {
  return uuidToId((await rowOf(cookie)).id, "sess")
}

describe("sliding sessions", () => {
  it("pushes out the expiry of a session used past day 7, and re-issues its cookie", async () => {
    const { cookie } = await signUp()
    const row = await rowOf(cookie)
    // Signed in eight days ago, last used an hour ago.
    const now = Date.now()
    await db
      .update(sessions)
      .set({
        expiresAt: new Date(now + 22 * DAY_MS),
        lastSeenAt: new Date(now - 3_600_000),
      })
      .where(eq(sessions.id, row.id))

    const used = await get("/auth/me", cookie).expect(200)

    const after = await rowOf(cookie)
    expect(after.expiresAt.getTime()).toBeGreaterThan(now + 29 * DAY_MS)
    expect(after.lastSeenAt.getTime()).toBeGreaterThanOrEqual(now - 1_000)
    // The browser's copy slides with it.
    const [line] = sessionCookieLines(used)
    const maxAge = Number(/Max-Age=(\d+)/.exec(line ?? "")?.[1])
    expect(maxAge).toBeGreaterThan(29 * 86_400)
  })

  it("leaves the expiry of a session younger than seven days where it was", async () => {
    const { cookie } = await signUp()
    const row = await rowOf(cookie)
    const now = Date.now()
    const expiresAt = new Date(now + 25 * DAY_MS)
    await db
      .update(sessions)
      .set({ expiresAt, lastSeenAt: new Date(now - 3_600_000) })
      .where(eq(sessions.id, row.id))

    await get("/auth/me", cookie).expect(200)

    const after = await rowOf(cookie)
    expect(after.expiresAt.getTime()).toBe(expiresAt.getTime())
    expect(after.lastSeenAt.getTime()).toBeGreaterThanOrEqual(now - 1_000)
  })

  it("refuses a session past its expiry", async () => {
    const { cookie } = await signUp()
    await db
      .update(sessions)
      .set({ expiresAt: new Date(Date.now() - 1_000) })
      .where(eq(sessions.id, (await rowOf(cookie)).id))
    await get("/auth/me", cookie).expect(401)
  })
})

describe("GET /auth/sessions", () => {
  it("lists each live session with its device, address and last use, marking the current one", async () => {
    const { email, cookie: firefox } = await signUp(FIREFOX)
    const chrome = await signedIn(email, CHROME)
    const ended = await signedIn(email, CHROME)
    await write("post", "/auth/logout", ended).expect(204)

    const listed = await get("/auth/sessions", chrome).expect(200)
    expect(listed.body).toMatchObject({ next_cursor: null, has_more: false })
    const rows = (listed.body.data as unknown[]).map((row) =>
      accountSessionSchema.parse(row)
    )

    // Newest first; the signed-out one is gone.
    expect(rows.map((row) => row.id)).toEqual([
      await sessionIdOf(chrome),
      await sessionIdOf(firefox),
    ])
    expect(rows.map((row) => [row.user_agent, row.current])).toEqual([
      [CHROME, true],
      [FIREFOX, false],
    ])
    for (const row of rows) {
      expect(row.ip).toEqual(expect.any(String))
      expect(Date.parse(row.last_seen_at)).toBeLessThanOrEqual(Date.now())
      expect(Date.parse(row.expires_at)).toBeGreaterThan(Date.now())
    }

    // From the other browser, the other one is current.
    const fromFirefox = await get("/auth/sessions", firefox).expect(200)
    expect(
      (fromFirefox.body.data as { current: boolean; user_agent: string }[])
        .filter((row) => row.current)
        .map((row) => row.user_agent)
    ).toEqual([FIREFOX])
  })

  it("keeps each account's sessions to itself", async () => {
    const first = await signUp()
    const second = await signUp()
    const listed = await get("/auth/sessions", first.cookie).expect(200)
    const ids = (listed.body.data as { id: string }[]).map((row) => row.id)
    expect(ids).not.toContain(await sessionIdOf(second.cookie))
    expect(ids).toEqual([await sessionIdOf(first.cookie)])
  })

  it("needs a session", async () => {
    await request(server()).get(`${API_BASE_PATH}/auth/sessions`).expect(401)
  })
})

describe("DELETE /auth/sessions/:sessionId", () => {
  it("signs one device out and leaves the others working", async () => {
    const { email, cookie: first } = await signUp()
    const second = await signedIn(email)
    const third = await signedIn(email)

    const ended = await write(
      "delete",
      `/auth/sessions/${await sessionIdOf(first)}`,
      second
    ).expect(204)
    expect(clearsCookie(ended)).toBe(false)

    await get("/auth/me", first).expect(401)
    await get("/auth/me", second).expect(200)
    await get("/auth/me", third).expect(200)

    // Ended once, it is not there to end again.
    await write(
      "delete",
      `/auth/sessions/${await sessionIdOf(first)}`,
      second
    ).expect(404)
  })

  it("answers another account's session, and one that never was, 404 and leaves it working", async () => {
    const mine = await signUp()
    const theirs = await signUp()

    const refused = await write(
      "delete",
      `/auth/sessions/${await sessionIdOf(theirs.cookie)}`,
      mine.cookie
    ).expect(404)
    expect(refused.body.code).toBe("not_found")
    await get("/auth/me", theirs.cookie).expect(200)

    await write(
      "delete",
      `/auth/sessions/${newId("sess")}`,
      mine.cookie
    ).expect(404)
  })

  it("refuses a malformed id, or one of another prefix, as 422", async () => {
    const { cookie } = await signUp()
    for (const id of ["not-an-id", newId("usr")]) {
      const refused = await write(
        "delete",
        `/auth/sessions/${id}`,
        cookie
      ).expect(422)
      expect(refused.body.errors[0]).toMatchObject({ path: "sessionId" })
    }
  })

  it("ends this browser's own session and clears its cookie", async () => {
    const { email, cookie } = await signUp()
    const other = await signedIn(email)

    const ended = await write(
      "delete",
      `/auth/sessions/${await sessionIdOf(cookie)}`,
      cookie
    ).expect(204)
    expect(clearsCookie(ended)).toBe(true)
    await get("/auth/me", cookie).expect(401)
    await get("/auth/me", other).expect(200)
  })

  it("needs the CSRF pair", async () => {
    const { cookie } = await signUp()
    await request(server())
      .delete(`${API_BASE_PATH}/auth/sessions/${await sessionIdOf(cookie)}`)
      .set("Cookie", cookie)
      .set("Origin", origin)
      .expect(403)
    await get("/auth/me", cookie).expect(200)
  })
})

describe("DELETE /auth/sessions, sign out everywhere", () => {
  it("invalidates every session within the request, this one included", async () => {
    const { email, cookie: first } = await signUp()
    const second = await signedIn(email)
    const third = await signedIn(email)

    const ended = await write("delete", "/auth/sessions", second).expect(204)
    expect(clearsCookie(ended)).toBe(true)

    for (const cookie of [first, second, third]) {
      await get("/auth/me", cookie).expect(401)
    }
    // The next sign-in starts a session of its own.
    await get("/auth/me", await signedIn(email)).expect(200)
  })

  it("leaves every other account signed in", async () => {
    const mine = await signUp()
    const theirs = await signUp()
    await write("delete", "/auth/sessions", mine.cookie).expect(204)
    await get("/auth/me", theirs.cookie).expect(200)
  })
})

describe("the session cap", () => {
  it(
    "evicts the oldest session when the twenty-first begins",
    { timeout: 60_000 },
    async () => {
      const { email, cookie: oldest } = await signUp()
      const cookies = [oldest]
      for (let i = 1; i < authConfig.maxSessionsPerUser; i += 1) {
        cookies.push(await signedIn(email))
      }
      // Twenty: every one still works.
      await get("/auth/me", oldest).expect(200)

      const newest = await signedIn(email)

      await get("/auth/me", oldest).expect(401)
      await get("/auth/me", cookies[1]!).expect(200)
      await get("/auth/me", newest).expect(200)
      const listed = await get(
        `/auth/sessions?limit=${authConfig.maxSessionsPerUser + 5}`,
        newest
      ).expect(200)
      expect(listed.body.data).toHaveLength(authConfig.maxSessionsPerUser)
    }
  )
})

describe("the sign-in lockout", () => {
  const { limit } = authConfig.loginAttempts

  async function failures(email: string, count: number): Promise<void> {
    for (let i = 0; i < count; i += 1) {
      await signIn(email, WRONG).expect(401)
    }
  }

  it("refuses the eleventh sign-in within fifteen minutes with 429, even with the right password", async () => {
    const { email } = await signUp()
    await failures(email, limit)

    const locked = await signIn(email, PASSWORD).expect(429)
    expect(locked.body.code).toBe("rate_limited")
    expect(Number(locked.headers["retry-after"])).toBeGreaterThan(0)
    expect(Number(locked.headers["retry-after"])).toBeLessThanOrEqual(
      authConfig.loginAttempts.windowMinutes * 60
    )
    expect(sessionCookieLines(locked)).toEqual([])

    await signIn(email, WRONG).expect(429)
  })

  it("locks an address with no account out exactly as one with an account", async () => {
    const { email } = await signUp()
    const nobody = `e2e-${randomUUID()}@example.com`
    await failures(email, limit)
    await failures(nobody, limit)

    const known = await signIn(email, PASSWORD).expect(429)
    const unknown = await signIn(nobody, PASSWORD).expect(429)
    expect({ code: unknown.body.code, detail: unknown.body.detail }).toEqual({
      code: known.body.code,
      detail: known.body.detail,
    })
  })

  it("does not count a successful sign-in as a failure", async () => {
    const { email } = await signUp()
    await failures(email, limit - 1)
    await signIn(email, PASSWORD).expect(200)
    // The tenth failure, not the eleventh attempt: still answered.
    await signIn(email, WRONG).expect(401)
    await signIn(email, PASSWORD).expect(429)
  })

  it("lets failures older than the window go", async () => {
    const { email } = await signUp()
    const stale = new Date(
      Date.now() - (authConfig.loginAttempts.windowMinutes + 1) * 60_000
    )
    await db
      .insert(loginAttempts)
      .values(
        Array.from({ length: limit }, () => ({ email, createdAt: stale }))
      )

    await signIn(email, PASSWORD).expect(200)
    // The stale rows were pruned by that check.
    const left = await db
      .select()
      .from(loginAttempts)
      .where(eq(loginAttempts.email, email))
    expect(left).toHaveLength(0)
  })

  it("counts per address: another account signs in while one is locked out", async () => {
    const locked = await signUp()
    const other = await signUp()
    await failures(locked.email, limit)
    await signIn(other.email, PASSWORD).expect(200)
  })

  it("counts the address however it is typed", async () => {
    const { email } = await signUp()
    await failures(email.toUpperCase(), limit)
    await signIn(email, PASSWORD).expect(429)
  })

  it("runs no more password checks than the limit, however many arrive at once", async () => {
    const nobody = `e2e-${randomUUID()}@example.com`
    const statuses = await Promise.all(
      Array.from({ length: limit + 5 }, () =>
        signIn(nobody, WRONG).then((response) => response.status)
      )
    )
    expect(statuses.filter((status) => status === 401)).toHaveLength(limit)
    expect(statuses.filter((status) => status === 429)).toHaveLength(5)
    const held = await db
      .select()
      .from(loginAttempts)
      .where(eq(loginAttempts.email, nobody))
    expect(held).toHaveLength(limit)
  })

  it("keeps no row for an address that signed in", async () => {
    const { email } = await signUp()
    await signIn(email, PASSWORD).expect(200)
    expect(
      await db
        .select()
        .from(loginAttempts)
        .where(eq(loginAttempts.email, email))
    ).toHaveLength(0)
  })
})

describe("sign-in and sign-out stay session records", () => {
  it("leaves the revoked sessions in place, stamped", async () => {
    const { email, userId } = await signUp()
    const other = await signedIn(email)
    await write("delete", "/auth/sessions", other).expect(204)
    const live = await db
      .select()
      .from(sessions)
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
    expect(live).toHaveLength(0)
    const all = await db
      .select()
      .from(sessions)
      .where(eq(sessions.userId, userId))
    expect(all).toHaveLength(2)
  })
})
