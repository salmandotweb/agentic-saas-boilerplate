import { getQueueToken } from "@nestjs/bullmq"
import { TerminusModule } from "@nestjs/terminus"
import { Test } from "@nestjs/testing"

import { TenantScopes } from "../common/tenant/tenant-scopes.js"
import { DATABASE } from "../database/inject-database.decorator.js"

import { DatabaseHealthIndicator } from "./database.health.js"
import { healthConfig } from "./health.config.js"
import { HealthController } from "./health.controller.js"
import { QueueHealthIndicator } from "./queue.health.js"

/**
 * The house pattern for a unit test: mock at the provider boundary
 * (`DATABASE`, `getQueueToken(...)`) and let the real class under test run.
 */
describe("HealthController", () => {
  async function createController({
    execute = async () => [],
    getJobCounts = async () => ({ waiting: 0 }),
    getWorkersCount = async () => 1,
  }: {
    execute?: () => Promise<unknown>
    getJobCounts?: () => Promise<Record<string, number>>
    getWorkersCount?: () => Promise<number>
  } = {}) {
    const moduleRef = await Test.createTestingModule({
      imports: [TerminusModule.forRoot({ logger: false })],
      controllers: [HealthController],
      providers: [
        DatabaseHealthIndicator,
        QueueHealthIndicator,
        // What the `TenantTransactionInterceptor` every controller carries
        // needs; the health route is scoped to no Workspace, so it opens none.
        TenantScopes,
        { provide: DATABASE, useValue: { execute } },
        {
          provide: getQueueToken(healthConfig.probeQueue),
          useValue: { getJobCounts, getWorkersCount },
        },
      ],
    }).compile()

    return moduleRef.get(HealthController)
  }

  it("reports ok when PostgreSQL and the queue backend both answer", async () => {
    const controller = await createController()

    const result = await controller.check()

    expect(result.status).toBe("ok")
    expect(result.info?.database?.status).toBe("up")
    expect(result.info?.queue).toMatchObject({
      status: "up",
      queue: healthConfig.probeQueue,
      workers: 1,
    })
  })

  it("fails the check when the database query throws", async () => {
    const controller = await createController({
      execute: () => Promise.reject(new Error("connection refused")),
    })

    await expect(controller.check()).rejects.toMatchObject({ status: 503 })
  })

  it("does not leak the driver message when the database is down", async () => {
    const controller = await createController({
      execute: () =>
        Promise.reject(new Error("password authentication failed for acme")),
    })

    await expect(controller.check()).rejects.toMatchObject({
      response: {
        details: {
          database: {
            status: "down",
            message: "The database did not answer the readiness check.",
          },
        },
      },
    })
  })

  it("fails the check when the queue backend is unreachable", async () => {
    const controller = await createController({
      getJobCounts: () => Promise.reject(new Error("schema missing")),
    })

    await expect(controller.check()).rejects.toMatchObject({ status: 503 })
  })

  describe("with a backend that takes the connection and never answers", () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    const never = () => new Promise<never>(() => undefined)

    it("fails the check once the database outlives the budget", async () => {
      const controller = await createController({ execute: never })

      const check = controller.check()
      const settled = expect(check).rejects.toMatchObject({
        status: 503,
        response: {
          details: {
            database: {
              status: "down",
              message: "The database did not answer the readiness check.",
            },
            queue: { status: "up" },
          },
        },
      })
      await vi.advanceTimersByTimeAsync(healthConfig.checkTimeoutMs)
      await settled
    })

    it("fails the check once the queue backend outlives the budget", async () => {
      const controller = await createController({ getJobCounts: never })

      const check = controller.check()
      const settled = expect(check).rejects.toMatchObject({
        status: 503,
        response: {
          details: {
            database: { status: "up" },
            queue: {
              status: "down",
              message: "The queue backend did not answer the readiness check.",
            },
          },
        },
      })
      await vi.advanceTimersByTimeAsync(healthConfig.checkTimeoutMs)
      await settled
    })
  })

  it("stays ok with no worker attached, which is normal in development", async () => {
    const controller = await createController({
      getWorkersCount: async () => 0,
    })

    const result = await controller.check()

    expect(result.status).toBe("ok")
    expect(result.info?.queue).toMatchObject({ workers: 0, reason: null })
  })
})
