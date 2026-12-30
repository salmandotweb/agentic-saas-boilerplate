import { getQueueToken } from "@nestjs/bullmq"
import { Global, type INestApplication, Module } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"
import request from "supertest"

import { configureApp } from "../app.setup.js"
import { TenantScopes } from "../common/tenant/tenant-scopes.js"
import { validateEnv } from "../config/env.js"
import { DATABASE } from "../database/inject-database.decorator.js"
import { QUEUE_NAMES } from "../queue/queue.constants.js"

import { HealthModule } from "./health.module.js"
import { WorkerHealthModule } from "./worker-health.module.js"

describe("worker health HTTP route", () => {
  let app: INestApplication | undefined

  afterEach(async () => {
    await app?.close()
  })

  async function boot({
    worker = true,
    keys = {},
    execute = async () => ({ rows: [] }),
  }: {
    worker?: boolean
    keys?: Record<string, string>
    execute?: () => Promise<unknown>
  } = {}) {
    @Global()
    @Module({
      providers: [
        {
          provide: ConfigService,
          useValue: new ConfigService(
            validateEnv({
              NODE_ENV: "test",
              DATABASE_URL: "postgresql://localhost/acme",
              ...keys,
            })
          ),
        },
        { provide: DATABASE, useValue: { execute } },
        ...QUEUE_NAMES.map((name) => ({
          provide: getQueueToken(name),
          useValue: {
            name,
            getJobCounts: async () => ({ waiting: 0 }),
            getWorkersCount: async () => 0,
            getJobs: async () => [],
          },
        })),
        TenantScopes,
      ],
      exports: [
        ConfigService,
        DATABASE,
        ...QUEUE_NAMES.map((name) => getQueueToken(name)),
        TenantScopes,
      ],
    })
    class Infrastructure {}

    const fixture = await Test.createTestingModule({
      imports: [
        Infrastructure,
        worker ? HealthModule.forWorker() : HealthModule,
      ],
    }).compile()
    const httpFixture = worker
      ? await Test.createTestingModule({
          imports: [WorkerHealthModule.forWorker(fixture)],
        }).compile()
      : fixture
    app = configureApp(httpFixture.createNestApplication())
    await app.init()
    return request(app.getHttpServer())
  }

  it("reports missing optional providers without failing readiness", async () => {
    const server = await boot()

    const response = await server.get("/api/v1/health").expect(200)

    expect(response.headers["cache-control"]).toBe("no-store")
    expect(response.body.status).toBe("ok")
    expect(response.body.details.providers).toEqual({
      status: "up",
      anthropic: false,
      openai: false,
    })
    expect(response.body.details.database.status).toBe("up")
    expect(response.body.details.queue.status).toBe("up")
    await server.get("/api/v1/workspaces").expect(404)
  })

  it("reports actual worker key presence and never the key", async () => {
    const server = await boot({
      keys: { ANTHROPIC_API_KEY: "private-worker-credential" },
    })

    const response = await server.get("/api/v1/health").expect(200)

    expect(response.body.details.providers).toEqual({
      status: "up",
      anthropic: true,
      openai: false,
    })
    expect(response.text).not.toContain("private-worker-credential")
  })

  it("preserves provider information when the database fails readiness", async () => {
    const server = await boot({
      execute: async () => {
        throw new Error("private-driver-detail")
      },
    })

    const response = await server.get("/api/v1/health").expect(503)

    expect(response.body.details.database.status).toBe("down")
    expect(response.body.details.providers).toEqual({
      status: "up",
      anthropic: false,
      openai: false,
    })
    expect(response.text).not.toContain("private-driver-detail")
  })

  it("leaves provider credentials out of API health", async () => {
    const server = await boot({
      worker: false,
      keys: { OPENAI_API_KEY: "private-worker-credential" },
    })

    const response = await server.get("/api/v1/health").expect(200)

    expect(response.body.details).not.toHaveProperty("providers")
    expect(response.text).not.toContain("private-worker-credential")
  })
})
