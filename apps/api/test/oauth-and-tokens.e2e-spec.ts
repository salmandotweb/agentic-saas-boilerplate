import { randomInt, randomUUID } from "node:crypto"

import type { INestApplication } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"
import {
  BROWSER_MARKER_HEADER,
  BROWSER_MARKER_VALUE,
  IDEMPOTENCY_KEY_HEADER,
} from "@acme/shared/constants/app"
import {
  cursorPageSchema,
  projectSchema,
  serviceTokenSchema,
} from "@acme/shared/schemas"
import { and, eq } from "drizzle-orm"
import request from "supertest"

import { AppModule } from "../src/app.module.js"
import { configureApp } from "../src/app.setup.js"
import { API_BASE_PATH } from "../src/common/api.constants.js"
import { OutboundHttp } from "../src/common/http/outbound-http.js"
import { ProblemDetailsFilter } from "../src/common/problems/problem-details.filter.js"
import type { MemberRole } from "../src/database/schema/enums.js"
import {
  auditEvents,
  members,
  oauthStates,
  projects,
  serviceTokens,
  userIdentities,
  users,
} from "../src/database/schema/index.js"
import { hashSecret } from "../src/modules/auth/core/session-token.js"
import { onPlan, uuidOf, verifyEmail } from "./builders.js"
import { fixtureDatabase } from "./setup/fixture-database.js"

/**
 * Federated sign-in and Workspace service tokens (scope 01; scope 05;
 * architecture 02 § Service tokens), over HTTP against the real PostgreSQL
 * from `DATABASE_URL`.
 *
 * OAuth: GitHub and Google through a stubbed `OutboundHttp` — PKCE, a state
 * spent once and bound to its cookie, a verified provider address, linking
 * and unlinking, and no provider credential stored. Service tokens: made by
 * an `admin` on a plan with the `service_tokens` feature, the secret shown
 * once and stored as its hash; a bearer acts in its own Workspace alone, as
 * a `member` at most and within the scopes it was given, on the routes that
 * declare one of them — never a session-only route — and its writes are
 * audited as the `service_token`; revoking or expiring it ends it at once.
 *
 * Run it with `pnpm --filter api test:e2e` after `pnpm db:up`
 * (its global setup migrates a database per worker).
 */

const PASSWORD = "correct horse battery staple"

let app: INestApplication
let origin: string
const db = fixtureDatabase()
let oauthEmail = ""
let oauthUserId = ""
let oauthVerified = true
const outbound = vi.fn(async (url: string) => {
  const body =
    url.endsWith("access_token") || url.endsWith("/token")
      ? { access_token: "provider-access-secret" }
      : url.endsWith("/user/emails")
        ? [{ email: oauthEmail, verified: oauthVerified, primary: true }]
        : url.endsWith("/userinfo")
          ? {
              sub: oauthUserId,
              email: oauthEmail,
              email_verified: oauthVerified,
              name: "OAuth User",
            }
          : { id: Number(oauthUserId), login: "oauth-user", name: "OAuth User" }
  return {
    status: 200,
    headers: {},
    body: JSON.stringify(body),
    host: new URL(url).host,
    bytes: 10,
    durationMs: 1,
  }
})

beforeAll(async () => {
  const fixture = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(OutboundHttp)
    .useValue({ request: outbound })
    .compile()
  app = configureApp(fixture.createNestApplication({ logger: false }))
  app.useGlobalFilters(new ProblemDetailsFilter())
  await app.init()
  const config = app.get(ConfigService)
  config.set("GITHUB_CLIENT_ID", "test-client")
  config.set("GITHUB_CLIENT_SECRET", "test-secret")
  config.set("GOOGLE_CLIENT_ID", "google-test-client")
  config.set("GOOGLE_CLIENT_SECRET", "google-test-secret")
  origin = config.get<string>("CORS_ORIGIN")!.split(",")[0]!.trim()
})
afterAll(async () => {
  await app?.close()
})
beforeEach(() => {
  oauthEmail = `oauth-${randomUUID()}@example.com`
  oauthUserId = String(Date.now() + randomInt(1000000))
  oauthVerified = true
  outbound.mockClear()
})

/** A call as `apps/web`'s `api()` sends it: a write carries the CSRF pair. */
function call(
  method: "get" | "post" | "patch" | "delete",
  path: string,
  cookie?: string
) {
  const response = request(app.getHttpServer())[method](
    `${API_BASE_PATH}${path}`
  )
  if (cookie) response.set("Cookie", cookie)
  if (method !== "get")
    response
      .set("Origin", origin)
      .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
  return response
}

/** A call as a machine makes it: the bearer, and nothing a browser adds. */
function asToken(
  method: "get" | "post" | "patch" | "delete",
  path: string,
  token: string
) {
  return request(app.getHttpServer())
    [method](`${API_BASE_PATH}${path}`)
    .set("Authorization", `Bearer ${token}`)
}

function cookieOf(response: request.Response, name = "acme_session") {
  return (
    (response.headers["set-cookie"] as unknown as string[])
      ?.find((line) => line.startsWith(`${name}=`))
      ?.split(";")[0] ?? ""
  )
}

interface Account {
  cookie: string
  /** The home sign-up made, where the account is `owner`: its `ws_` id. */
  ws: string
  /** The `usr_` id. */
  user: string
}

async function account(name = "Token Owner"): Promise<Account> {
  const signed = await call("post", "/auth/register")
    .send({
      email: `tokens-${randomUUID()}@example.com`,
      name,
      password: PASSWORD,
    })
    .expect(201)
  const cookie = cookieOf(signed)
  const me = await call("get", "/auth/me", cookie).expect(200)
  return {
    cookie,
    ws: me.body.data.workspaces[0].id as string,
    user: me.body.data.user.id as string,
  }
}

/** Another account, a Member of `home`'s Workspace at `role`. */
async function aMemberOf(home: Account, role: MemberRole): Promise<Account> {
  const member = await account(`Walking ${role}`)
  await db.insert(members).values({
    workspaceId: uuidOf(home.ws),
    userId: uuidOf(member.user),
    role,
  })
  return { ...member, ws: home.ws }
}

async function aProject(home: Account, name: string): Promise<string> {
  const created = await call(
    "post",
    `/workspaces/${home.ws}/projects`,
    home.cookie
  )
    .send({ name })
    .expect(201)
  return created.body.data.id as string
}

/** A token made over HTTP by `maker`, an admin or the owner of `home`. */
async function issue(
  home: Account,
  scopes: string[],
  maker: Account = home
): Promise<{ id: string; token: string }> {
  const created = await call(
    "post",
    `/workspaces/${home.ws}/service-tokens`,
    maker.cookie
  )
    .send({ name: "Pipeline", scopes, expires_in_days: 30 })
    .expect(201)
  return created.body.data as { id: string; token: string }
}

/** A Workspace on Pro, whose plan includes service tokens. */
async function aProHome(): Promise<Account> {
  const home = await account()
  await onPlan(db, uuidOf(home.ws), "pro")
  return home
}

async function startOAuth(
  provider = "github",
  cookie?: string,
  query: object = {}
) {
  const started = await call("get", `/auth/oauth/${provider}`, cookie)
    .query(query)
    .expect(302)
  const url = new URL(started.headers.location as string)
  expect(url.searchParams.get("code_challenge_method")).toBe("S256")
  expect(url.searchParams.get("code_challenge")).toHaveLength(43)
  return {
    state: url.searchParams.get("state")!,
    cookie: cookieOf(started, `acme_oauth_${provider}`),
  }
}

async function finishOAuth(
  started: Awaited<ReturnType<typeof startOAuth>>,
  provider = "github",
  extraCookie = ""
) {
  return call(
    "get",
    `/auth/oauth/${provider}/callback`,
    [started.cookie, extraCookie].filter(Boolean).join("; ")
  )
    .query({ state: started.state, code: "provider-code" })
    .expect(302)
}

describe("OAuth sign-in", () => {
  it("accepts provider response extensions without accepting duplicate security fields or redirect hints", async () => {
    const started = await startOAuth("google", undefined, {
      next: "/account/security",
    })
    const completed = await call(
      "get",
      "/auth/oauth/google/callback",
      started.cookie
    )
      .query({
        state: started.state,
        code: "provider-code",
        scope: "openid email profile",
        authuser: "0",
        hd: "example.com",
        prompt: "consent",
        iss: "https://accounts.google.com",
        provider_extension: "future-value",
        next: "https://untrusted.example/redirect",
      })
      .expect(302)
    expect(new URL(completed.headers.location as string).pathname).toBe(
      "/account/security"
    )
    await call("get", "/auth/me", cookieOf(completed)).expect(200)
    expect(outbound).toHaveBeenCalledTimes(2)

    for (const key of ["state", "code"]) {
      const retry = await startOAuth("google")
      const parameters = new URLSearchParams({
        state: retry.state,
        code: "provider-code",
      })
      parameters.append(key, "duplicate")
      const refused = await call(
        "get",
        `/auth/oauth/google/callback?${parameters}`,
        retry.cookie
      ).expect(302)
      expect(refused.headers.location).toContain("/sign-in?oauth=failed")
      expect(cookieOf(refused, "acme_oauth_google")).toBe("acme_oauth_google=")
      expect(outbound).toHaveBeenCalledTimes(2)
    }
  })

  it("keeps a failed account link on security and clears malformed callback cookies", async () => {
    const owner = await account()
    const link = await startOAuth("google", owner.cookie, { intent: "link" })
    oauthVerified = false
    const failed = await finishOAuth(link, "google", owner.cookie)
    expect(failed.headers.location).toContain("/account/security?oauth=failed")
    const malformed = await call(
      "get",
      "/auth/oauth/google/callback",
      link.cookie
    )
      .query({ code: "missing-state" })
      .expect(302)
    expect(malformed.headers.location).toContain("/sign-in?oauth=failed")
    expect(cookieOf(malformed, "acme_oauth_google")).toBe("acme_oauth_google=")
  })

  it("creates a verified home and session, spends state once, and never persists provider credentials", async () => {
    const started = await startOAuth("github", undefined, {
      next: "/account/security",
    })
    const completed = await finishOAuth(started)
    expect(completed.headers.location).toContain("/account/security")
    const me = await call("get", "/auth/me", cookieOf(completed)).expect(200)
    expect(me.body.data.user.email_verified_at).not.toBeNull()
    expect(me.body.data.workspaces).toEqual([
      expect.objectContaining({ role: "owner", plan: "free" }),
    ])
    const linked = await call(
      "get",
      "/auth/identities",
      cookieOf(completed)
    ).expect(200)
    expect(linked.body.data[0]).toMatchObject({
      provider: "github",
      can_unlink: false,
    })
    await call(
      "delete",
      `/auth/identities/${linked.body.data[0].id}`,
      cookieOf(completed)
    ).expect(409)
    const states = await db
      .select()
      .from(oauthStates)
      .where(eq(oauthStates.stateHash, hashSecret(started.state)))
    expect(states[0]?.consumedAt).toBeInstanceOf(Date)
    expect(JSON.stringify(states)).not.toContain("provider-access-secret")
    const replay = await finishOAuth(started)
    expect(replay.headers.location).toContain("oauth=failed")
    expect(outbound).toHaveBeenCalledTimes(3)
  })

  it("refuses an absent cookie, expired state and an unverified provider email", async () => {
    const started = await startOAuth()
    const missing = await finishOAuth({ ...started, cookie: "" })
    expect(missing.headers.location).toContain("oauth=failed")
    expect(outbound).not.toHaveBeenCalled()
    await db
      .update(oauthStates)
      .set({ expiresAt: new Date(0) })
      .where(eq(oauthStates.stateHash, hashSecret(started.state)))
    expect((await finishOAuth(started)).headers.location).toContain(
      "oauth=failed"
    )
    oauthVerified = false
    expect((await finishOAuth(await startOAuth())).headers.location).toContain(
      "oauth=failed"
    )
    expect(
      await db.select().from(users).where(eq(users.email, oauthEmail))
    ).toHaveLength(0)
  })

  it("links verified email matches and explicit Google identities to the same account", async () => {
    const owner = await account()
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, uuidOf(owner.user)))
    oauthEmail = user!.email
    await verifyEmail(db, user!.id)
    const completed = await finishOAuth(await startOAuth())
    const me = await call("get", "/auth/me", cookieOf(completed)).expect(200)
    expect(me.body.data.user.id).toBe(owner.user)
    oauthEmail = `other-${randomUUID()}@example.com`
    const link = await startOAuth("google", owner.cookie, { intent: "link" })
    expect(
      (await finishOAuth(link, "google", owner.cookie)).headers.location
    ).toContain("/account/security")
    const identities = await call(
      "get",
      "/auth/identities",
      owner.cookie
    ).expect(200)
    expect(identities.body.data).toHaveLength(2)
    for (const identity of identities.body.data)
      await call(
        "delete",
        `/auth/identities/${identity.id}`,
        owner.cookie
      ).expect(204)
    expect(
      await db
        .select()
        .from(userIdentities)
        .where(eq(userIdentities.userId, uuidOf(owner.user)))
    ).toHaveLength(0)
  })

  it("asks an unverified account with the provider's address to sign in with its password first", async () => {
    const owner = await account()
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, uuidOf(owner.user)))
    oauthEmail = user!.email

    const refused = await finishOAuth(await startOAuth())

    expect(refused.headers.location).toContain("oauth=failed")
    expect(
      await db
        .select()
        .from(userIdentities)
        .where(eq(userIdentities.userId, user!.id))
    ).toHaveLength(0)
  })
})

describe("a service token", () => {
  it("is made by an admin on Pro, reads Projects as a bearer, is refused a write and a session-only route, and its writes are audited as service_token", async () => {
    const owner = await aProHome()
    const admin = await aMemberOf(owner, "admin")
    const project = await aProject(owner, "Pipeline target")

    // Made by the admin, with `projects:read` alone.
    const reader = await issue(owner, ["projects:read"], admin)
    expect(reader.token).toMatch(/^acme_tok_ws_[0-9a-z]{26}\.[\w-]{43}$/)
    expect(reader.id).toMatch(/^key_/)

    // It lists and reads the Workspace's Projects.
    const listed = cursorPageSchema(projectSchema).parse(
      (
        await asToken(
          "get",
          `/workspaces/${owner.ws}/projects`,
          reader.token
        ).expect(200)
      ).body
    )
    expect(listed.data.map((row) => row.id)).toEqual([project])
    await asToken("get", `/projects/${project}`, reader.token).expect(200)

    // It may not create one without `projects:write`, and none is created.
    const refused = await asToken(
      "post",
      `/workspaces/${owner.ws}/projects`,
      reader.token
    )
      .send({ name: "Not allowed" })
      .expect(403)
    expect(refused.body).toMatchObject({
      code: "forbidden",
      detail: "This token does not have the required permission.",
    })
    expect(
      await db
        .select()
        .from(projects)
        .where(eq(projects.workspaceId, uuidOf(owner.ws)))
    ).toHaveLength(1)

    // Nor reach a route a person must call.
    const sessionOnly = await asToken(
      "get",
      `/workspaces/${owner.ws}/members`,
      reader.token
    ).expect(403)
    expect(sessionOnly.body).toMatchObject({
      code: "forbidden",
      detail: "Service tokens cannot access this action. Sign in to continue.",
    })

    // One with `projects:write` creates, and the log names the token.
    const writer = await issue(owner, ["projects:write"], admin)
    const created = await asToken(
      "post",
      `/workspaces/${owner.ws}/projects`,
      writer.token
    )
      .send({ name: "Made by the pipeline" })
      .expect(201)
    expect(created.body.data).toMatchObject({
      name: "Made by the pipeline",
      created_by: null,
    })
    const recorded = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.workspaceId, uuidOf(owner.ws)),
          eq(auditEvents.actorType, "service_token")
        )
      )
    expect(recorded).toEqual([
      expect.objectContaining({
        event: "project.created",
        actorId: uuidOf(writer.id),
        payload: {
          project_id: uuidOf(created.body.data.id as string),
          name: "Made by the pipeline",
        },
      }),
    ])
  })

  it("is refused on Free as 403 feature_not_available, and below admin with 403 naming the floor", async () => {
    const free = await account()
    const onFree = await call(
      "post",
      `/workspaces/${free.ws}/service-tokens`,
      free.cookie
    )
      .send({
        name: "Pipeline",
        scopes: ["projects:read"],
        expires_in_days: 30,
      })
      .expect(403)
    expect(onFree.body.code).toBe("feature_not_available")

    const pro = await aProHome()
    const member = await aMemberOf(pro, "member")
    const below = await call(
      "post",
      `/workspaces/${pro.ws}/service-tokens`,
      member.cookie
    )
      .send({
        name: "Pipeline",
        scopes: ["projects:read"],
        expires_in_days: 30,
      })
      .expect(403)
    expect(below.body).toMatchObject({
      code: "forbidden",
      detail: "Only admins and the owner can do this. You're a member.",
    })
    for (const home of [free, pro]) {
      expect(
        await db
          .select()
          .from(serviceTokens)
          .where(eq(serviceTokens.workspaceId, uuidOf(home.ws)))
      ).toHaveLength(0)
    }
  })

  it("shows its secret once, answered no-store, and keeps only the secret's hash", async () => {
    const owner = await aProHome()
    const created = await call(
      "post",
      `/workspaces/${owner.ws}/service-tokens`,
      owner.cookie
    )
      .send({
        name: "Pipeline",
        scopes: ["projects:read"],
        expires_in_days: 90,
      })
      .expect(201)
    expect(created.headers["cache-control"]).toBe("no-store")
    const issued = created.body.data as { id: string; token: string }

    const [stored] = await db
      .select()
      .from(serviceTokens)
      .where(eq(serviceTokens.id, uuidOf(issued.id)))
    expect(stored?.secretHash).toBe(hashSecret(issued.token))
    expect(JSON.stringify(stored)).not.toContain(issued.token)
    const list = await call(
      "get",
      `/workspaces/${owner.ws}/service-tokens`,
      owner.cookie
    ).expect(200)
    expect(JSON.stringify(list.body)).not.toContain(issued.token)
    const [listed] = cursorPageSchema(serviceTokenSchema).parse(list.body).data
    expect(listed).toMatchObject({
      id: issued.id,
      name: "Pipeline",
      scopes: ["projects:read"],
      revoked_at: null,
      last_used_at: null,
    })
  })

  it("acts in its own Workspace alone: another Workspace's items are 404", async () => {
    const owner = await aProHome()
    const foreign = await aProHome()
    const theirs = await aProject(foreign, "Not yours")
    const { token } = await issue(owner, ["projects:read"])

    await asToken("get", `/workspaces/${foreign.ws}/projects`, token).expect(
      404
    )
    await asToken("get", `/projects/${theirs}`, token).expect(404)
  })

  it("acts as a member at most: it may rename a Project but not archive or delete one", async () => {
    const owner = await aProHome()
    const project = await aProject(owner, "Before")
    const { token } = await issue(owner, ["projects:read", "projects:write"])

    const renamed = await asToken("patch", `/projects/${project}`, token)
      .send({ name: "After" })
      .expect(200)
    expect(renamed.body.data.name).toBe("After")
    await asToken("patch", `/projects/${project}`, token)
      .send({ archived: true })
      .expect(403)
    await asToken("delete", `/projects/${project}`, token).expect(403)

    const [row] = await db
      .select()
      .from(projects)
      .where(eq(projects.id, uuidOf(project)))
    expect(row).toMatchObject({ name: "After", archivedAt: null })
  })

  it("needs no browser pair, and cannot borrow a session: a bearer beside a cookie reaches only token routes", async () => {
    const owner = await aProHome()
    const { token } = await issue(owner, ["projects:read", "projects:write"])

    // No `Origin` and no marker: a machine sends neither.
    await asToken("post", `/workspaces/${owner.ws}/projects`, token)
      .send({ name: "No browser here" })
      .expect(201)
    // A cookie beside the bearer does not lend its person to a session route.
    for (const path of ["/auth/me", `/workspaces/${owner.ws}/audit-events`]) {
      const refused = await asToken("get", path, token)
        .set("Cookie", owner.cookie)
        .expect(403)
      expect(refused.body.code, path).toBe("forbidden")
    }
    await asToken("post", `/workspaces/${owner.ws}/service-tokens`, token)
      .set("Cookie", owner.cookie)
      .send({
        name: "Minted by a token",
        scopes: ["projects:read"],
        expires_in_days: 30,
      })
      .expect(403)
  })

  it("replays a keyed create once, as it does a person's", async () => {
    const owner = await aProHome()
    const { token } = await issue(owner, ["projects:write"])
    const key = randomUUID()

    const create = () =>
      asToken("post", `/workspaces/${owner.ws}/projects`, token)
        .set(IDEMPOTENCY_KEY_HEADER, key)
        .send({ name: "Keyed by a pipeline" })
    const first = await create().expect(201)
    const again = await create().expect(201)

    expect(again.text).toBe(first.text)
    expect(
      await db
        .select()
        .from(projects)
        .where(eq(projects.workspaceId, uuidOf(owner.ws)))
    ).toHaveLength(1)
  })

  it("is refused at once once revoked or expired, and 401 for a secret of any other shape", async () => {
    const owner = await aProHome()
    const admin = await aMemberOf(owner, "admin")
    const revoked = await issue(owner, ["projects:read"])
    const expired = await issue(owner, ["projects:read"])
    const path = `/workspaces/${owner.ws}/projects`
    await asToken("get", path, revoked.token).expect(200)

    await call(
      "delete",
      `/workspaces/${owner.ws}/service-tokens/${revoked.id}`,
      admin.cookie
    ).expect(204)
    const refused = await asToken("get", path, revoked.token).expect(401)
    expect(refused.body).toMatchObject({
      code: "unauthenticated",
      detail: "This service token is invalid, revoked or expired.",
    })
    const [row] = await db
      .select()
      .from(serviceTokens)
      .where(eq(serviceTokens.id, uuidOf(revoked.id)))
    expect(row?.revokedBy).toBe(uuidOf(admin.user))
    expect(row?.lastUsedAt).toBeInstanceOf(Date)
    // Revoking it again finds nothing to revoke.
    await call(
      "delete",
      `/workspaces/${owner.ws}/service-tokens/${revoked.id}`,
      owner.cookie
    ).expect(404)

    await db
      .update(serviceTokens)
      .set({ expiresAt: new Date(0) })
      .where(eq(serviceTokens.id, uuidOf(expired.id)))
    await asToken("get", path, expired.token).expect(401)

    for (const secret of [
      "not-a-token",
      `${revoked.token.slice(0, -1)}x`,
      `acme_tok_${owner.ws}.${"a".repeat(43)}`,
    ]) {
      await asToken("get", path, secret).expect(401)
    }
    await request(app.getHttpServer())
      .get(`${API_BASE_PATH}${path}`)
      .set("Authorization", "Basic dXNlcjpwYXNz")
      .expect(401)
  })

  it("keeps working after a downgrade until it expires or is revoked, though no new one can be made", async () => {
    const owner = await aProHome()
    const { token } = await issue(owner, ["projects:read"])
    await onPlan(db, uuidOf(owner.ws), "free")

    await asToken("get", `/workspaces/${owner.ws}/projects`, token).expect(200)
    const refused = await call(
      "post",
      `/workspaces/${owner.ws}/service-tokens`,
      owner.cookie
    )
      .send({ name: "Another", scopes: ["projects:read"], expires_in_days: 30 })
      .expect(403)
    expect(refused.body.code).toBe("feature_not_available")
  })
})
