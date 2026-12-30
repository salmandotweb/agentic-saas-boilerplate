import { getQueueToken } from "@nestjs/bullmq"
import { Global, Module } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"
import request from "supertest"

import { configureApp } from "./app.setup.js"
import { type Env, validateEnv } from "./config/env.js"
import { DATABASE } from "./database/inject-database.decorator.js"
import { WorkerHealthModule } from "./health/worker-health.module.js"
import { QUEUES } from "./queue/queue.constants.js"
import { WorkerModule } from "./worker.module.js"

// Replace only process infrastructure: provider validation and the real worker
// module graph still run, without creating database pools or queue consumers.
vi.mock("./core.module.js", () => ({ CoreModule: class CoreModule {} }))

function workerFixture(
  values: Record<string, unknown>,
  onApplicationBootstrap = vi.fn()
) {
  @Global()
  @Module({
    providers: [
      {
        provide: ConfigService,
        useValue: new ConfigService<Env, true>(
          validateEnv({
            NODE_ENV: "test",
            DATABASE_URL: "postgresql://localhost/acme",
            ...values,
          })
        ),
      },
    ],
    exports: [ConfigService],
  })
  class Configuration {}

  return Test.createTestingModule({
    imports: [Configuration, WorkerModule],
    providers: [
      { provide: "bootstrap-observer", useValue: { onApplicationBootstrap } },
    ],
  }).useMocker((token) => {
    if (token === DATABASE) return { execute: async () => [] }
    if (Object.values(QUEUES).some((queue) => token === getQueueToken(queue))) {
      return {
        getJobCounts: async () => ({ waiting: 0 }),
        upsertJobScheduler: async () => undefined,
        getWorkersCount: async () => 1,
      }
    }
    return {}
  })
}

describe("worker provider startup validation", () => {
  it("serves health alone and closes the worker when the listener shuts down", async () => {
    const worker = await workerFixture({}).compile()
    await worker.init()
    const closeWorker = vi.spyOn(worker, "close")
    const fixture = await Test.createTestingModule({
      imports: [WorkerHealthModule.forWorker(worker)],
    }).compile()
    const listener = configureApp(fixture.createNestApplication())
    await listener.init()
    try {
      const server = request(listener.getHttpServer())
      await server.get("/api/v1/health").expect(200)
      for (const route of ["auth/me", "auth/sessions", "workspaces"]) {
        await server.get(`/api/v1/${route}`).expect(404)
      }
    } finally {
      await listener.close()
    }
    expect(closeWorker).toHaveBeenCalledOnce()
  })

  it("refuses missing declared credentials before any bootstrap hooks can run", async () => {
    const bootstrapped = vi.fn()

    await expect(
      workerFixture(
        { MODEL_PROVIDERS_CONFIGURED: "anthropic" },
        bootstrapped
      ).compile()
    ).rejects.toThrow("ANTHROPIC_API_KEY")

    expect(bootstrapped).not.toHaveBeenCalled()
  })

  it.each([
    {},
    {
      MODEL_PROVIDERS_CONFIGURED: "openai",
      OPENAI_API_KEY: "worker-test-credential",
    },
  ])(
    "boots when declared provider credentials are satisfied",
    async (values) => {
      const bootstrapped = vi.fn()
      const worker = await workerFixture(values, bootstrapped).compile()
      try {
        await worker.init()
        expect(bootstrapped).toHaveBeenCalledOnce()
      } finally {
        await worker.close()
      }
    }
  )
})
