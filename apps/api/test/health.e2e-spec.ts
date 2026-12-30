import { randomUUID } from "node:crypto"
import { createServer, type Server, type Socket } from "node:net"

import { getQueueToken } from "@nestjs/bullmq"
import type { INestApplication } from "@nestjs/common"
import { Test } from "@nestjs/testing"
import { type ConnectionOptions, type PostgresPoolConfig, Queue } from "bullmq"
import { Pool } from "pg"
import request from "supertest"

import { configureApp } from "../src/app.setup.js"
import { API_BASE_PATH } from "../src/common/api.constants.js"
import { ProblemDetailsFilter } from "../src/common/problems/problem-details.filter.js"
import { CoreModule } from "../src/core.module.js"
import { PG_POOL } from "../src/database/inject-database.decorator.js"
import { healthConfig } from "../src/health/health.config.js"
import { HealthModule } from "../src/health/health.module.js"
import { queueConfig } from "../src/queue/queue.config.js"

/**
 * The smallest end-to-end proof that the infrastructure is wired: it boots
 * `CoreModule` against the real PostgreSQL from `DATABASE_URL`, which
 * validates the environment, opens the pool and migrates the `bullmq` schema
 * on first connect. Then readiness against backends it cannot reach (scope
 * 10, "Logging, request correlation, health endpoints"; architecture 09 §
 * Health): a database or a queue backend that refuses the connection, and
 * one that takes it and never answers, each fail the check with `503`, and a
 * probe queue with no worker does not.
 *
 * Run it with `pnpm --filter api test:e2e` after `pnpm db:up`.
 */

const HEALTH = `${API_BASE_PATH}/health`

/** This worker's database URL with its host and port swapped for `port`'s. */
function databaseUrlAt(port: number): string {
  const url = new URL(process.env.DATABASE_URL!)
  url.hostname = "127.0.0.1"
  url.port = String(port)
  return url.toString()
}

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      resolve(typeof address === "object" && address ? address.port : 0)
    })
  })
}

/** A port nothing listens on: bound, read and let go. */
async function aClosedPort(): Promise<number> {
  const server = createServer()
  const port = await listen(server)
  await new Promise((resolve) => server.close(resolve))
  return port
}

/** A backend that accepts every connection and never says a word. */
async function aSilentBackend(): Promise<{
  port: number
  close: () => Promise<void>
}> {
  const sockets = new Set<Socket>()
  const server = createServer((socket) => void sockets.add(socket))
  const port = await listen(server)
  return {
    port,
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

/** A queue under a name of its own, on the backend `connectionString` names. */
function aProbeQueue(connectionString: string): Queue {
  const queue = new Queue(`health-probe-${randomUUID().slice(0, 8)}`, {
    connection: {
      connectionString,
      schema: queueConfig.schema,
      max: 1,
    } satisfies PostgresPoolConfig as ConnectionOptions,
  })
  // An unreachable backend is the point here, not a crash.
  queue.on("error", () => undefined)
  return queue
}

async function boot(
  override: (
    builder: ReturnType<typeof Test.createTestingModule>
  ) => void = () => undefined
): Promise<INestApplication> {
  const builder = Test.createTestingModule({
    imports: [CoreModule, HealthModule],
  })
  override(builder)
  const fixture = await builder.compile()
  const app = configureApp(fixture.createNestApplication({ logger: false }))
  app.useGlobalFilters(new ProblemDetailsFilter())
  await app.init()
  return app
}

describe("GET /health", () => {
  let app: INestApplication

  beforeAll(async () => {
    app = await boot()
  })

  afterAll(async () => {
    await app?.close()
  })

  it("reports the database and the queue backend as up", async () => {
    const response = await request(app.getHttpServer()).get(HEALTH).expect(200)

    expect(response.headers["cache-control"]).toBe("no-store")
    expect(response.body).toMatchObject({
      status: "ok",
      info: {
        database: { status: "up" },
        queue: { status: "up" },
      },
    })
  })

  it("echoes the request id the caller supplied", async () => {
    const response = await request(app.getHttpServer())
      .get(HEALTH)
      .set("X-Request-Id", "req_e2e_health")
      .expect(200)

    expect(response.headers["x-request-id"]).toBe("req_e2e_health")
  })

  it("answers an unknown route with problem+json", async () => {
    const response = await request(app.getHttpServer())
      .get(`${API_BASE_PATH}/nothing-here`)
      .expect(404)

    expect(response.headers["content-type"]).toContain(
      "application/problem+json"
    )
    expect(response.body).toMatchObject({
      type: "urn:acme:problem:not_found",
      code: "not_found",
      status: 404,
    })
    expect(response.body.request_id).toMatch(/^req_/)
  })
})

describe("GET /health against a backend it cannot reach", () => {
  it("fails with 503 when PostgreSQL refuses the connection", async () => {
    const port = await aClosedPort()
    // The pool's own provider checks the role before it hands the pool out,
    // on the real connection in the preceding suite. This case replaces that
    // provider, check included, with a deliberately unreachable pool.
    const app = await boot((builder) =>
      builder.overrideProvider(PG_POOL).useValue(
        new Pool({
          connectionString: databaseUrlAt(port),
          connectionTimeoutMillis: 1_000,
        })
      )
    )
    try {
      const response = await request(app.getHttpServer())
        .get(HEALTH)
        .expect(503)

      expect(response.headers["cache-control"]).toBe("no-store")
      expect(response.body).toMatchObject({
        status: "error",
        details: {
          database: {
            status: "down",
            message: "The database did not answer the readiness check.",
          },
          queue: { status: "up" },
        },
      })
    } finally {
      await app.close()
    }
  })

  it("fails with 503 when the queue backend refuses the connection", async () => {
    const queue = aProbeQueue(databaseUrlAt(await aClosedPort()))
    const app = await boot((builder) =>
      builder
        .overrideProvider(getQueueToken(healthConfig.probeQueue))
        .useValue(queue)
    )
    try {
      const response = await request(app.getHttpServer())
        .get(HEALTH)
        .expect(503)

      expect(response.body).toMatchObject({
        status: "error",
        details: {
          database: { status: "up" },
          queue: {
            status: "down",
            message: "The queue backend did not answer the readiness check.",
          },
        },
      })
    } finally {
      await app.close()
      await queue.close().catch(() => undefined)
    }
  })

  it("fails with 503 within its budget when the queue backend never answers", async () => {
    const backend = await aSilentBackend()
    const queue = aProbeQueue(databaseUrlAt(backend.port))
    const app = await boot((builder) =>
      builder
        .overrideProvider(getQueueToken(healthConfig.probeQueue))
        .useValue(queue)
    )
    try {
      const startedAt = Date.now()
      const response = await request(app.getHttpServer())
        .get(HEALTH)
        .expect(503)
      const elapsed = Date.now() - startedAt

      expect(response.body).toMatchObject({
        details: {
          database: { status: "up" },
          queue: { status: "down" },
        },
      })
      expect(elapsed).toBeGreaterThanOrEqual(healthConfig.checkTimeoutMs - 50)
      expect(elapsed).toBeLessThan(healthConfig.checkTimeoutMs + 2_000)
    } finally {
      await app.close()
      await backend.close()
      await queue.close().catch(() => undefined)
    }
  })

  it("stays 200 with no worker on the probe queue", async () => {
    const queue = aProbeQueue(process.env.DATABASE_URL!)
    const app = await boot((builder) =>
      builder
        .overrideProvider(getQueueToken(healthConfig.probeQueue))
        .useValue(queue)
    )
    try {
      const response = await request(app.getHttpServer())
        .get(HEALTH)
        .expect(200)

      expect(response.body).toMatchObject({
        status: "ok",
        info: { queue: { status: "up", workers: 0, reason: null } },
      })
    } finally {
      await app.close()
      await queue.close()
    }
  })
})
