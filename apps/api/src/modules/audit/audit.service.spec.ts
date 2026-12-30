import { describe, expect, it, vi } from "vitest"
import { PgTransaction } from "drizzle-orm/pg-core"

import type { TenantDb } from "../../database/database.types.js"
import type { CursorCodec } from "../../common/http/cursor.js"
import { AuditRefusedError } from "./core/audit-entry.js"
import type { AuditRepository } from "./audit.repository.js"
import { AuditService } from "./audit.service.js"

const WORKSPACE = "0190d1c0-0000-7000-8000-000000000001"
const USER = "0190d1c0-0000-7000-8000-000000000002"

/** A handle that passes the transaction check without a database behind it. */
function aTransaction(): TenantDb {
  return Object.create(PgTransaction.prototype) as TenantDb
}

function service() {
  const insert = vi.fn(async () => undefined)
  const repository = { insert } as unknown as AuditRepository
  return {
    insert,
    audit: new AuditService(repository, {} as CursorCodec),
  }
}

describe("AuditService.record", () => {
  it("writes the event on the transaction it was handed", async () => {
    const { audit, insert } = service()
    const tx = aTransaction()
    await audit.record(tx, {
      workspaceId: WORKSPACE,
      event: "member.joined",
      actorType: "user",
      actorId: USER,
      payload: { user_id: USER, role: "owner" },
    })
    expect(insert).toHaveBeenCalledWith(tx, {
      workspaceId: WORKSPACE,
      event: "member.joined",
      actorType: "user",
      actorId: USER,
      payload: { user_id: USER, role: "owner" },
    })
  })

  it("refuses the root pool, which would commit the event alone", async () => {
    const { audit, insert } = service()
    await expect(
      audit.record({} as TenantDb, {
        workspaceId: WORKSPACE,
        event: "member.joined",
        actorType: "user",
        actorId: USER,
      })
    ).rejects.toBeInstanceOf(AuditRefusedError)
    expect(insert).not.toHaveBeenCalled()
  })

  it("refuses a malformed entry before anything is written", async () => {
    const { audit, insert } = service()
    await expect(
      audit.record(aTransaction(), {
        workspaceId: WORKSPACE,
        event: "member.invited",
        actorType: "user",
        actorId: USER,
        payload: { email: "ada@example.com" },
      })
    ).rejects.toBeInstanceOf(AuditRefusedError)
    expect(insert).not.toHaveBeenCalled()
  })
})
