import { type CallHandler, type ExecutionContext, Logger } from "@nestjs/common"
import { Reflector } from "@nestjs/core"
import { PgDialect } from "drizzle-orm/pg-core"
import type { SQL } from "drizzle-orm"
import { defer, lastValueFrom, of } from "rxjs"

import { apiConfig } from "../api.config.js"
import { ROUTE_CLASS_KEY } from "../route-class.decorator.js"
import { TenantScopes } from "./tenant-scopes.js"
import { TenantTransactionInterceptor } from "./tenant-transaction.interceptor.js"
import { TENANT_STREAM_KEY } from "./tenant-stream.decorator.js"
import {
  afterTenantCommit,
  setWorkspaceContext,
  tenantDb,
  TenantStorage,
  workspace,
} from "./tenant.storage.js"
import type { WorkspaceContext } from "./workspace-context.js"

const WORKSPACE = "01990000-0000-7000-8000-000000000010"
const PROJECT = "01990000-0000-7000-8000-000000000020"

const context: WorkspaceContext = {
  requestId: "req_1",
  actor: { kind: "user", userId: "01990000-0000-7000-8000-000000000030" },
  workspaceId: WORKSPACE,
  projectId: PROJECT,
  role: "owner",
} as WorkspaceContext

function httpContext(request: object, routeClass?: string): ExecutionContext {
  class Handler {}
  if (routeClass) Reflect.defineMetadata(ROUTE_CLASS_KEY, routeClass, Handler)
  return {
    getType: () => "http",
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => Handler,
    getClass: () => Handler,
  } as unknown as ExecutionContext
}

/** The `set_config` values `withTenant` sent, in order. */
function settingsSent(execute: ReturnType<typeof vi.fn>): unknown[] {
  const statement = execute.mock.calls[0]![0] as SQL
  return new PgDialect().sqlToQuery(statement).params
}

describe("TenantTransactionInterceptor", () => {
  const tx = { execute: vi.fn() }
  const db = {
    transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(tx)),
  }
  let interceptor: TenantTransactionInterceptor

  beforeEach(() => {
    vi.clearAllMocks()
    db.transaction.mockImplementation(
      async (fn: (tx: unknown) => Promise<unknown>) => fn(tx)
    )
    interceptor = new TenantTransactionInterceptor(
      new Reflector(),
      new TenantScopes(db as never)
    )
  })

  function scoped(): object {
    const request = {}
    setWorkspaceContext(request as never, context)
    return request
  }

  it("runs a scoped handler in one transaction, with the Workspace and the route class's timeout", async () => {
    const handler: CallHandler = {
      handle: () =>
        defer(async () => ({ context: workspace(), db: tenantDb() })),
    }

    const result = await lastValueFrom(
      interceptor.intercept(httpContext(scoped(), "mutation"), handler)
    )

    expect(db.transaction).toHaveBeenCalledTimes(1)
    expect(result).toEqual({ context, db: tx })
    expect(settingsSent(tx.execute)).toEqual([
      WORKSPACE,
      PROJECT,
      String(apiConfig.statementTimeouts.mutation),
    ])
  })

  it("falls back to the detail class on a route that declares none", async () => {
    await lastValueFrom(
      interceptor.intercept(httpContext(scoped()), { handle: () => of("ok") })
    )
    expect(settingsSent(tx.execute)[2]).toBe(
      String(apiConfig.statementTimeouts.detail)
    )
  })

  it("does not hold a transaction for an explicit stream handler", async () => {
    const execution = httpContext(scoped(), "detail")
    Reflect.defineMetadata(TENANT_STREAM_KEY, true, execution.getHandler())
    await lastValueFrom(
      interceptor.intercept(execution, { handle: () => of("stream") })
    )
    expect(db.transaction).not.toHaveBeenCalled()
  })

  it("enqueues durable work after the commit, outside the scope", async () => {
    const events: string[] = []
    db.transaction.mockImplementationOnce(async (fn) => {
      const result = await fn(tx)
      events.push("committed")
      return result
    })
    const handler: CallHandler = {
      handle: () =>
        defer(async () => {
          events.push("written")
          afterTenantCommit(async () => {
            expect(TenantStorage.current()).toBeUndefined()
            events.push("enqueued")
          })
          return "run"
        }),
    }

    await expect(
      lastValueFrom(interceptor.intercept(httpContext(scoped()), handler))
    ).resolves.toBe("run")
    expect(events).toEqual(["written", "committed", "enqueued"])
  })

  it("enqueues nothing when the handler throws or the commit fails", async () => {
    const enqueue = vi.fn(async () => {})
    const failing: CallHandler = {
      handle: () =>
        defer(async () => {
          afterTenantCommit(enqueue)
          throw new Error("rolled back")
        }),
    }
    await expect(
      lastValueFrom(interceptor.intercept(httpContext(scoped()), failing))
    ).rejects.toThrow("rolled back")
    expect(enqueue).not.toHaveBeenCalled()

    db.transaction.mockImplementationOnce(async (fn) => {
      await fn(tx)
      throw new Error("commit failed")
    })
    const succeeding: CallHandler = {
      handle: () =>
        defer(async () => {
          afterTenantCommit(enqueue)
          return "run"
        }),
    }
    await expect(
      lastValueFrom(interceptor.intercept(httpContext(scoped()), succeeding))
    ).rejects.toThrow("commit failed")
    expect(enqueue).not.toHaveBeenCalled()
  })

  it("answers the request when an after-commit enqueue fails, logs it, and runs the rest", async () => {
    const logged = vi
      .spyOn(Logger.prototype, "error")
      .mockImplementation(() => {})
    const later = vi.fn(async () => {})
    const handler: CallHandler = {
      handle: () =>
        defer(async () => {
          afterTenantCommit(async () => {
            throw new Error("queue down")
          })
          afterTenantCommit(later)
          return "run"
        }),
    }
    await expect(
      lastValueFrom(interceptor.intercept(httpContext(scoped()), handler))
    ).resolves.toBe("run")
    expect(later).toHaveBeenCalledTimes(1)
    expect(logged).toHaveBeenCalledWith(
      expect.objectContaining({ request_id: "req_1", workspace_id: WORKSPACE }),
      "after-commit callback failed"
    )
    logged.mockRestore()
  })

  it("leaves a request with no Workspace untouched, with no transaction", async () => {
    const handler: CallHandler = {
      handle: () => defer(async () => TenantStorage.current()),
    }
    await expect(
      lastValueFrom(interceptor.intercept(httpContext({}), handler))
    ).resolves.toBeUndefined()
    expect(db.transaction).not.toHaveBeenCalled()
  })
})
