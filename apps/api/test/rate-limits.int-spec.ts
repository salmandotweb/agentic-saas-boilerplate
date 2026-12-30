import { createHash, randomUUID } from "node:crypto"

import type { INestApplication } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import type { NestExpressApplication } from "@nestjs/platform-express"
import { Test } from "@nestjs/testing"
import { uuidToId } from "@acme/shared/types/ids"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/node-postgres"
import { Pool } from "pg"
import request from "supertest"

import { AppModule } from "../src/app.module.js"
import { configureApp } from "../src/app.setup.js"
import { API_BASE_PATH } from "../src/common/api.constants.js"
import { rateLimitConfig } from "../src/common/rate-limit/rate-limit.config.js"
import { RateLimitStorageRepository } from "../src/common/rate-limit/rate-limit-storage.repository.js"
import { TenantScopes } from "../src/common/tenant/tenant-scopes.js"
import type { Env } from "../src/config/env.js"
import type { Database } from "../src/database/database.types.js"
import * as schema from "../src/database/schema/index.js"
import { rateLimitBuckets, sessions } from "../src/database/schema/index.js"
import { authConfig } from "../src/modules/auth/auth.config.js"
import { generateSessionSecret } from "../src/modules/auth/core/session-token.js"
import { aServiceTokenIn, aWorkspace } from "./builders.js"
import { fixtureDatabase } from "./setup/fixture-database.js"

let app: INestApplication
let db: Database
let replicaPool: Pool
let storage: RateLimitStorageRepository
let replica: RateLimitStorageRepository
let origin: string

beforeAll(async () => {
  const fixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()
  app = configureApp(fixture.createNestApplication({ logger: false }))
  await app.init()
  const config = app.get<ConfigService<Env, true>>(ConfigService)
  db = fixtureDatabase()
  storage = app.get(RateLimitStorageRepository)
  replicaPool = new Pool({
    connectionString: config.get("DATABASE_URL", { infer: true }),
    max: 2,
  })
  replica = new RateLimitStorageRepository(
    drizzle({ client: replicaPool, schema, casing: "snake_case" })
  )
  origin = config.get("CORS_ORIGIN", { infer: true }).split(",")[0]!.trim()
})

afterEach(async () => {
  await db.delete(rateLimitBuckets)
  ;(app as NestExpressApplication).set("trust proxy", 0)
})
afterAll(async () => {
  await replicaPool?.end()
  await app?.close()
})

function key() {
  return createHash("sha256").update(randomUUID()).digest("hex")
}

async function cookie(userId?: string) {
  const id = userId ?? (await aWorkspace(db)).ownerId
  const value = generateSessionSecret()
  await db.insert(sessions).values({
    userId: id,
    secretHash: value.hash,
    expiresAt: new Date(Date.now() + 86_400_000),
  })
  return {
    value: `${authConfig.cookieName}=${value.secret}`,
    userId: id,
    secret: value.secret,
  }
}

function write(path: string) {
  return request(app.getHttpServer())
    .post(`${API_BASE_PATH}${path}`)
    .set("Origin", origin)
    .set("X-Requested-With", "acme-web")
}

function checkHeaders(
  response: request.Response,
  limit: number,
  remaining: number
) {
  expect(response.headers["x-ratelimit-limit"]).toBe(String(limit))
  expect(response.headers["x-ratelimit-remaining"]).toBe(String(remaining))
  expect(Number(response.headers["x-ratelimit-reset"])).toBeGreaterThan(0)
  expect(Number(response.headers["x-ratelimit-reset"])).toBeLessThanOrEqual(60)
}

describe("PostgreSQL rate limits", () => {
  it("admits exactly the limit under concurrent independent replica pools", async () => {
    const bucket = key()
    const attempts = await Promise.all(
      Array.from({ length: 64 }, (_, index) =>
        (index % 2 ? storage : replica).increment(bucket, 60_000, 10, 60_000)
      )
    )
    expect(attempts.filter((result) => !result.isBlocked)).toHaveLength(10)
    expect(attempts.filter((result) => result.isBlocked)).toHaveLength(54)
    const [row] = await db
      .select()
      .from(rateLimitBuckets)
      .where(eq(rateLimitBuckets.key, bucket))
    expect(row?.totalHits).toBe(11)
    const expiry = row!.expiresAt
    await replica.increment(bucket, 60_000, 10, 60_000)
    const [blocked] = await db
      .select()
      .from(rateLimitBuckets)
      .where(eq(rateLimitBuckets.key, bucket))
    expect(blocked?.expiresAt).toEqual(expiry)
    await db
      .update(rateLimitBuckets)
      .set({ expiresAt: new Date(0) })
      .where(eq(rateLimitBuckets.key, bucket))
    expect(await storage.increment(bucket, 60_000, 10, 60_000)).toMatchObject({
      totalHits: 1,
      isBlocked: false,
      timeToExpire: 60,
    })
  })

  it("cleans only a bounded expired batch and preserves live counters", async () => {
    await db.insert(rateLimitBuckets).values(
      Array.from({ length: rateLimitConfig.cleanupBatchSize + 3 }, () => ({
        key: key(),
        totalHits: 1,
        expiresAt: new Date(0),
      }))
    )
    const live = key()
    await db.insert(rateLimitBuckets).values({
      key: live,
      totalHits: 4,
      expiresAt: new Date(Date.now() + 60_000),
    })
    const fresh = new RateLimitStorageRepository(db)
    await fresh.increment(live, 60_000, 10, 60_000)
    const rows = await db.select().from(rateLimitBuckets)
    expect(rows).toHaveLength(4)
    expect(rows.find((row) => row.key === live)?.totalHits).toBe(5)
  })

  it("refuses to borrow a root connection inside a tenant scope", async () => {
    const home = await aWorkspace(db)
    await expect(
      app
        .get(TenantScopes)
        .run({ workspaceId: home.workspaceId }, () =>
          storage.increment(key(), 60_000, 10, 60_000)
        )
    ).rejects.toThrow("before the tenant transaction")
  })

  it("shares anonymous auth limits across routes despite forged cookies and forwarded addresses", async () => {
    expect(app.getHttpAdapter().getInstance().get("trust proxy")).toBe(0)
    for (let index = 0; index < rateLimitConfig.auth.limit; index++) {
      const response = await write(index % 2 ? "/auth/login" : "/auth/register")
        .set("X-Forwarded-For", `198.51.100.${index + 1}`)
        .set("Cookie", `${authConfig.cookieName}=forged-${index}`)
        .send({})
        .expect(422)
      checkHeaders(response, 30, 29 - index)
    }
    const blocked = await write("/auth/login").send({}).expect(429)
    expect(blocked.body.code).toBe("rate_limited")
    expect(blocked.headers["content-type"]).toContain(
      "application/problem+json"
    )
    checkHeaders(blocked, 30, 0)
    expect(blocked.headers["retry-after"]).toBe(
      blocked.headers["x-ratelimit-reset"]
    )
  })

  it("uses verified session ids across routes and keeps another session independent", async () => {
    const first = await cookie()
    const second = await cookie(first.userId)
    const response = await request(app.getHttpServer())
      .get(`${API_BASE_PATH}/auth/me`)
      .set("Cookie", first.value)
      .expect(200)
    checkHeaders(response, 300, 299)
    const [bucket] = await db.select().from(rateLimitBuckets)
    expect(bucket?.key).toMatch(/^[a-f0-9]{64}$/)
    expect(bucket?.key).not.toContain(first.secret)
    await db
      .update(rateLimitBuckets)
      .set({ totalHits: 300 })
      .where(eq(rateLimitBuckets.key, bucket!.key))
    const blocked = await request(app.getHttpServer())
      .get(`${API_BASE_PATH}/auth/sessions`)
      .set("Cookie", first.value)
      .expect(429)
    checkHeaders(blocked, 300, 0)
    const independent = await request(app.getHttpServer())
      .get(`${API_BASE_PATH}/auth/me`)
      .set("Cookie", second.value)
      .expect(200)
    checkHeaders(independent, 300, 299)
    for (let index = 0; index < 2; index++) {
      const denied = await request(app.getHttpServer())
        .get(`${API_BASE_PATH}/workspaces`)
        .set("Cookie", `${authConfig.cookieName}=invalid-${index}`)
        .expect(401)
      checkHeaders(denied, 300, 299 - index)
    }
  })

  it("keys a service token's requests by the token, so two tokens from one address count apart", async () => {
    const home = await aWorkspace(db)
    const [first, second] = [
      await aServiceTokenIn(db, {
        workspaceId: home.workspaceId,
        createdBy: home.ownerId,
        scopes: ["projects:read"],
      }),
      await aServiceTokenIn(db, {
        workspaceId: home.workspaceId,
        createdBy: home.ownerId,
        scopes: ["projects:read"],
      }),
    ]
    const path = `${API_BASE_PATH}/workspaces/${uuidToId(home.workspaceId, "ws")}/projects`
    const response = await request(app.getHttpServer())
      .get(path)
      .set("Authorization", `Bearer ${first.token}`)
      .expect(200)
    checkHeaders(response, 300, 299)
    const [bucket] = await db.select().from(rateLimitBuckets)
    expect(bucket?.key).not.toContain(first.token)
    await db
      .update(rateLimitBuckets)
      .set({ totalHits: 300 })
      .where(eq(rateLimitBuckets.key, bucket!.key))

    const blocked = await request(app.getHttpServer())
      .get(path)
      .set("Authorization", `Bearer ${first.token}`)
      .expect(429)
    checkHeaders(blocked, 300, 0)
    const independent = await request(app.getHttpServer())
      .get(path)
      .set("Authorization", `Bearer ${second.token}`)
      .expect(200)
    checkHeaders(independent, 300, 299)
  })

  it("honors trusted proxy hops and groups IPv6 hosts within the same subnet", async () => {
    ;(app as NestExpressApplication).set("trust proxy", 1)
    const first = await write("/auth/login")
      .set("X-Forwarded-For", "198.51.100.88, 2001:db8:1:1::1")
      .send({})
      .expect(422)
    const same = await write("/auth/login")
      .set("X-Forwarded-For", "198.51.100.99, 2001:db8:1:1::2")
      .send({})
      .expect(422)
    const other = await write("/auth/login")
      .set("X-Forwarded-For", "198.51.100.99, 2001:db8:1:2::1")
      .send({})
      .expect(422)
    checkHeaders(first, 30, 29)
    checkHeaders(same, 30, 28)
    checkHeaders(other, 30, 29)
  })
})
