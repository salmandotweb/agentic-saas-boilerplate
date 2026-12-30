import type { INestApplication } from "@nestjs/common"
import { Test } from "@nestjs/testing"
import { newUuid } from "@acme/shared/types/ids"
import { eq, sql } from "drizzle-orm"

import { TenantScopes } from "../src/common/tenant/tenant-scopes.js"
import { CoreModule } from "../src/core.module.js"
import type { Database } from "../src/database/database.types.js"
import { PG_RESTRICT_VIOLATION, pgErrorOf } from "../src/database/pg-errors.js"
import { auditEvents, projects } from "../src/database/schema/index.js"
import { WorkspacesRepository } from "../src/modules/workspaces/workspaces.repository.js"
import { aProjectIn, anAuditEventIn, aWorkspace } from "./builders.js"
import { fixtureDatabase } from "./setup/fixture-database.js"

/**
 * The audit log is append-only (ADR-009; scope 04; architecture 03 § The
 * audit log). `audit_events_no_update_delete` ships in
 * `0001_security.sql`: every `UPDATE` and `DELETE` raises with
 * SQLSTATE 23001 — from the owner too, who is not held back by the runtime
 * role's missing privileges — except the cascade of a Workspace deletion,
 * which sets `app.deleting_workspace_id` for its own transaction. What the
 * runtime role may not even attempt is `row-level-security.int-spec.ts`'s.
 *
 * A real PostgreSQL, a real transaction, no HTTP (architecture 08). Run it
 * with `pnpm --filter api test:e2e` after `pnpm db:up` (its global
 * setup migrates a database per worker).
 */

let app: INestApplication
let db: Database
let repository: WorkspacesRepository
let scopes: TenantScopes

beforeAll(async () => {
  const fixture = await Test.createTestingModule({
    imports: [CoreModule],
    providers: [WorkspacesRepository],
  }).compile()
  app = fixture.createNestApplication({ logger: false })
  await app.init()
  db = fixtureDatabase()
  repository = app.get(WorkspacesRepository)
  scopes = app.get(TenantScopes)
})

afterAll(async () => {
  await app?.close()
})

/**
 * `WorkspacesRepository.delete`'s ownership check, passed by anyone: the
 * trigger is under test here, and who may delete is `members.e2e-spec.ts`'s.
 */
function anyOwner(): void {}

/**
 * The delete as `DELETE /workspaces/:workspaceId` runs it: in the tenant
 * scope the request opens for the Workspace, whatever spelling of its id
 * the path carried.
 */
function deleteWorkspace(workspaceId: string, spelled = workspaceId) {
  return scopes.run({ workspaceId }, () => repository.delete(spelled, anyOwner))
}

/** The trigger's refusal, from under Drizzle's "Failed query" wrapper. */
async function refusal(
  write: Promise<unknown>
): Promise<{ code: string; message: string }> {
  try {
    await write
  } catch (error) {
    const pg = pgErrorOf(error)
    if (pg instanceof Error) return { code: pg.code, message: pg.message }
    throw error
  }
  throw new Error("The write went through")
}

async function eventExists(eventId: string): Promise<boolean> {
  const rows = await db
    .select()
    .from(auditEvents)
    .where(eq(auditEvents.id, eventId))
  return rows.length === 1
}

describe("audit_events_no_update_delete", () => {
  it("refuses an UPDATE, the owner's included, and keeps the row as it was", async () => {
    const { workspaceId } = await aWorkspace(db)
    const event = await anAuditEventIn(db, { workspaceId })

    expect(
      await refusal(
        db
          .update(auditEvents)
          .set({ event: "project.deleted" })
          .where(eq(auditEvents.id, event))
      )
    ).toEqual({
      code: PG_RESTRICT_VIOLATION,
      message: "audit_events is append-only (attempted UPDATE)",
    })
    const [row] = await db
      .select({ event: auditEvents.event })
      .from(auditEvents)
      .where(eq(auditEvents.id, event))
    expect(row?.event).toBe("project.created")
  })

  it("refuses an UPDATE even while a deletion of its own Workspace is announced", async () => {
    const { workspaceId } = await aWorkspace(db)
    const event = await anAuditEventIn(db, { workspaceId })

    const outcome = await refusal(
      db.transaction(async (tx) => {
        await tx.execute(
          sql`select set_config('app.deleting_workspace_id', ${workspaceId}, true)`
        )
        await tx
          .update(auditEvents)
          .set({ payload: { rewritten: true } })
          .where(eq(auditEvents.id, event))
      })
    )
    expect(outcome).toEqual({
      code: PG_RESTRICT_VIOLATION,
      message: "audit_events is append-only (attempted UPDATE)",
    })
  })

  it("refuses a direct DELETE and keeps the row", async () => {
    const { workspaceId } = await aWorkspace(db)
    const event = await anAuditEventIn(db, { workspaceId })

    expect(
      await refusal(db.delete(auditEvents).where(eq(auditEvents.id, event)))
    ).toEqual({
      code: PG_RESTRICT_VIOLATION,
      message: "audit_events is append-only (attempted DELETE)",
    })
    expect(await eventExists(event)).toBe(true)
  })

  it("refuses a DELETE whose setting names another Workspace", async () => {
    const { workspaceId } = await aWorkspace(db)
    const event = await anAuditEventIn(db, { workspaceId })

    const outcome = await refusal(
      db.transaction(async (tx) => {
        await tx.execute(
          sql`select set_config('app.deleting_workspace_id', ${newUuid()}, true)`
        )
        await tx.delete(auditEvents).where(eq(auditEvents.id, event))
      })
    )
    expect(outcome.code).toBe(PG_RESTRICT_VIOLATION)
    expect(await eventExists(event)).toBe(true)
  })

  it("keeps a Project's events when the Project is deleted, which no key ties them to", async () => {
    const { workspaceId } = await aWorkspace(db)
    const projectId = await aProjectIn(db, { workspaceId })
    const event = await anAuditEventIn(db, {
      workspaceId,
      payload: { project_id: projectId, name: "Deleted later" },
    })

    await db.delete(projects).where(eq(projects.id, projectId))

    expect(await eventExists(event)).toBe(true)
  })

  it("lets a Workspace deletion take its own record, and only its own", async () => {
    const deleted = await aWorkspace(db)
    const kept = await aWorkspace(db)
    const gone = await anAuditEventIn(db, { workspaceId: deleted.workspaceId })
    const stays = await anAuditEventIn(db, { workspaceId: kept.workspaceId })

    await deleteWorkspace(deleted.workspaceId)

    expect(await eventExists(gone)).toBe(false)
    expect(await eventExists(stays)).toBe(true)
  })

  it("matches the Workspace however the caller spelled its id", async () => {
    const { workspaceId } = await aWorkspace(db)
    const event = await anAuditEventIn(db, { workspaceId })

    await deleteWorkspace(workspaceId, workspaceId.toUpperCase())

    expect(await eventExists(event)).toBe(false)
  })

  it("forgets the announcement with the transaction that made it", async () => {
    const { workspaceId } = await aWorkspace(db)
    const event = await anAuditEventIn(db, { workspaceId })
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`select set_config('app.deleting_workspace_id', ${workspaceId}, true)`
      )
    })

    const outcome = await refusal(
      db.delete(auditEvents).where(eq(auditEvents.id, event))
    )
    expect(outcome.code).toBe(PG_RESTRICT_VIOLATION)
    expect(await eventExists(event)).toBe(true)
  })
})
