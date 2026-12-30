import { Logger } from "@nestjs/common"
import type { SQL } from "drizzle-orm"
import { PgDialect } from "drizzle-orm/pg-core"

import { inJobContext } from "../../telemetry/log-context.js"

import { TenantScopes } from "./tenant-scopes.js"
import {
  afterTenantCommit,
  tenantDb,
  TenantStorage,
  WorkspaceContextMissing,
  workspace,
} from "./tenant.storage.js"

const WORKSPACE = "01990000-0000-7000-8000-000000000010"

function sqlOf(statement: unknown): { sql: string; params: unknown[] } {
  return new PgDialect().sqlToQuery(statement as SQL)
}

describe("TenantScopes", () => {
  const tx = { execute: vi.fn() }
  const db = {
    transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(tx)),
  }
  const scopes = new TenantScopes(db as never)

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("gives a job's scope its transaction but no request context", async () => {
    const seen = await scopes.run({ workspaceId: WORKSPACE }, async () => ({
      db: tenantDb(),
      workspaceId: TenantStorage.current()?.workspaceId,
    }))
    expect(seen).toEqual({ db: tx, workspaceId: WORKSPACE })
    await expect(
      scopes.run({ workspaceId: WORKSPACE }, async () => workspace())
    ).rejects.toBeInstanceOf(WorkspaceContextMissing)
  })

  it("refuses to open a scope inside another, which would hold a second connection", async () => {
    await expect(
      scopes.run({ workspaceId: WORKSPACE }, () =>
        scopes.run({ workspaceId: WORKSPACE }, async () => "nested")
      )
    ).rejects.toThrow("second connection")
    expect(db.transaction).toHaveBeenCalledTimes(1)
  })

  it("runs the after-commit callbacks in order, once committed", async () => {
    const order: string[] = []
    await scopes.run({ workspaceId: WORKSPACE }, async () => {
      afterTenantCommit(async () => void order.push("first"))
      afterTenantCommit(async () => void order.push("second"))
      order.push("written")
    })
    expect(order).toEqual(["written", "first", "second"])
  })

  it("logs a job's failed callback without wiping the job's request id", async () => {
    const logged = vi
      .spyOn(Logger.prototype, "error")
      .mockImplementation(() => undefined)

    await inJobContext(
      { queue: "mail", job: "send-mail", job_id: "mail/1", requestId: "req_1" },
      () =>
        scopes.run({ workspaceId: WORKSPACE }, async () => {
          afterTenantCommit(async () => {
            throw new Error("queue down")
          })
        })
    )

    const [fields] = logged.mock.calls[0] as [object, string]
    expect(fields).toMatchObject({ workspace_id: WORKSPACE })
    expect(fields).not.toHaveProperty("request_id")
    logged.mockRestore()
  })

  it("lets a worker retry failed follow-ups after draining every committed callback", async () => {
    const logged = vi
      .spyOn(Logger.prototype, "error")
      .mockImplementation(() => undefined)
    const failure = new Error("queue down")
    const order: string[] = []
    await expect(
      scopes.run(
        { workspaceId: WORKSPACE, throwOnAfterCommitError: true },
        async () => {
          afterTenantCommit(async () => {
            expect(TenantStorage.current()).toBeUndefined()
            order.push("failed enqueue")
            throw failure
          })
          afterTenantCommit(async () => void order.push("remaining enqueue"))
          order.push("committed state")
        }
      )
    ).rejects.toBe(failure)
    expect(order).toEqual([
      "committed state",
      "failed enqueue",
      "remaining enqueue",
    ])
    expect(logged).toHaveBeenCalledTimes(1)
    logged.mockRestore()
  })

  it("enters a Workspace on a transaction the caller holds, where nothing can be enqueued", async () => {
    const held = { execute: vi.fn() }
    const seen = await scopes.within(held as never, WORKSPACE, async () => {
      expect(() => afterTenantCommit(async () => {})).toThrow(
        WorkspaceContextMissing
      )
      return tenantDb()
    })

    expect(seen).toBe(held)
    expect(db.transaction).not.toHaveBeenCalled()
    const statement = sqlOf(held.execute.mock.calls[0]![0])
    expect(statement.sql).toContain("set_config('app.workspace_id'")
    expect(statement.params).toEqual([WORKSPACE])
  })

  it("leaves no scope behind outside a run", () => {
    expect(TenantStorage.current()).toBeUndefined()
    expect(() => tenantDb()).toThrow(WorkspaceContextMissing)
    expect(() => afterTenantCommit(async () => {})).toThrow(
      WorkspaceContextMissing
    )
  })
})
