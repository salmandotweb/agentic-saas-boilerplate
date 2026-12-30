import type { INestApplication } from "@nestjs/common"
import { Test } from "@nestjs/testing"
import type { AuditEvent } from "@acme/shared/constants/enums"
import { and, eq } from "drizzle-orm"

import { TenantScopes } from "../src/common/tenant/tenant-scopes.js"
import type { WorkspaceContext } from "../src/common/tenant/workspace-context.js"
import { CoreModule } from "../src/core.module.js"
import type { Database, TenantDb } from "../src/database/database.types.js"
import { auditEvents, projects } from "../src/database/schema/index.js"
import { AuditService } from "../src/modules/audit/audit.service.js"
import {
  type AuditEntryInput,
  AuditRefusedError,
} from "../src/modules/audit/core/audit-entry.js"
import { ProjectsModule } from "../src/modules/projects/projects.module.js"
import { ProjectsService } from "../src/modules/projects/projects.service.js"
import { aWorkspace, type BuiltWorkspace } from "./builders.js"
import { fixtureDatabase } from "./setup/fixture-database.js"

/**
 * `AuditService.record(tx, …)`, the only writer of `audit_events` (ADR-009;
 * scope 04), against the real PostgreSQL: an event commits and rolls back
 * with the transaction it is handed; the writer refuses the root pool and
 * every entry `auditEntryProblem` forbids before writing anything; and a
 * forced failure of the record inside a `project.created` transaction rolls
 * the Project back. The trigger's cases are `audit-append-only.int-spec.ts`'s.
 *
 * One module against the same database, no HTTP (architecture 08). Run it
 * with `pnpm --filter api test:e2e` after `pnpm db:up` (its global
 * setup migrates a database per worker).
 */

let app: INestApplication
let db: Database
let audit: AuditService
let projectsService: ProjectsService
let scopes: TenantScopes

beforeAll(async () => {
  const fixture = await Test.createTestingModule({
    imports: [CoreModule, ProjectsModule],
  }).compile()
  app = fixture.createNestApplication({ logger: false })
  await app.init()
  db = fixtureDatabase()
  audit = app.get(AuditService)
  projectsService = app.get(ProjectsService)
  scopes = app.get(TenantScopes)
})

afterAll(async () => {
  await app?.close()
})

afterEach(() => {
  vi.restoreAllMocks()
})

function eventsIn(workspaceId: string, event?: AuditEvent) {
  return db
    .select()
    .from(auditEvents)
    .where(
      event
        ? and(
            eq(auditEvents.workspaceId, workspaceId),
            eq(auditEvents.event, event)
          )
        : eq(auditEvents.workspaceId, workspaceId)
    )
}

/**
 * `POST /workspaces/:workspaceId/projects` as the request runs it: in its
 * scope, with the owner's context as `AccessGuard` builds it.
 */
function createProject({ workspaceId, ownerId }: BuiltWorkspace, name: string) {
  const context: WorkspaceContext = {
    requestId: "req_audit_int",
    actor: { kind: "user", userId: ownerId, sessionId: "session" },
    workspaceId,
    role: "owner",
  }
  return scopes.run({ workspaceId, context }, () =>
    projectsService.create(context, { name })
  )
}

function joined({ workspaceId, ownerId }: BuiltWorkspace): AuditEntryInput {
  return {
    workspaceId,
    event: "member.joined",
    actorType: "user",
    actorId: ownerId,
    payload: { user_id: ownerId, role: "owner" },
  }
}

describe("AuditService.record", () => {
  it("commits with the transaction it is handed", async () => {
    const workspace = await aWorkspace(db)
    await db.transaction((tx) => audit.record(tx, joined(workspace)))

    const [event] = await eventsIn(workspace.workspaceId)
    expect(event).toMatchObject({
      event: "member.joined",
      actorType: "user",
      actorId: workspace.ownerId,
      payload: { user_id: workspace.ownerId, role: "owner" },
    })
  })

  it("leaves no event when that transaction rolls back", async () => {
    const workspace = await aWorkspace(db)
    await expect(
      db.transaction(async (tx) => {
        await audit.record(tx, joined(workspace))
        throw new Error("the change fails after its event")
      })
    ).rejects.toThrow("the change fails after its event")

    expect(await eventsIn(workspace.workspaceId)).toHaveLength(0)
  })

  it("refuses the root pool, which is no transaction, and writes nothing", async () => {
    const workspace = await aWorkspace(db)
    // Only a cast gets the root pool past `record`'s type: an event written
    // there would commit with no change beside it.
    const rootPool = db as unknown as TenantDb
    await expect(
      audit.record(rootPool, joined(workspace))
    ).rejects.toBeInstanceOf(AuditRefusedError)

    expect(await eventsIn(workspace.workspaceId)).toHaveLength(0)
  })

  it("refuses an event outside AUDIT_EVENT and writes nothing", async () => {
    const workspace = await aWorkspace(db)
    await expect(
      db.transaction((tx) =>
        audit.record(tx, {
          ...joined(workspace),
          event: "member.promoted" as AuditEvent,
        })
      )
    ).rejects.toThrow('"member.promoted" is not an audit event')

    expect(await eventsIn(workspace.workspaceId)).toHaveLength(0)
  })

  it("refuses a user entry that names no actor, and a system entry that names one", async () => {
    const workspace = await aWorkspace(db)
    for (const entry of [
      { ...joined(workspace), actorId: null },
      { ...joined(workspace), actorType: "system" as const },
    ]) {
      await expect(
        db.transaction((tx) => audit.record(tx, entry))
      ).rejects.toBeInstanceOf(AuditRefusedError)
    }

    expect(await eventsIn(workspace.workspaceId)).toHaveLength(0)
  })

  it("refuses an email address in the payload, however deep, and writes nothing", async () => {
    const workspace = await aWorkspace(db)
    for (const payload of [
      { email: "grace@example.com" },
      { invitee: { addresses: ["grace@example.com"] } },
    ]) {
      await expect(
        db.transaction((tx) =>
          audit.record(tx, { ...joined(workspace), payload })
        )
      ).rejects.toThrow("never an email address")
    }

    expect(await eventsIn(workspace.workspaceId)).toHaveLength(0)
  })

  it("writes a Project's name as it was typed, even one shaped like an address", async () => {
    const workspace = await aWorkspace(db)
    await db.transaction((tx) =>
      audit.record(tx, {
        workspaceId: workspace.workspaceId,
        event: "project.created",
        actorType: "user",
        actorId: workspace.ownerId,
        payload: { name: "team@acme.io" },
      })
    )

    const [event] = await eventsIn(workspace.workspaceId, "project.created")
    expect(event?.payload).toEqual({ name: "team@acme.io" })
  })
})

// A change and its event commit together or not at all (ADR-009): a forced
// failure of the record inside a `project.created` transaction rolls the
// Project back, proven here against the service and over HTTP in
// `audit.e2e-spec.ts` for every event.
describe("a record inside the change's transaction", () => {
  it("rolls the Project back when the project.created record fails", async () => {
    const workspace = await aWorkspace(db)
    const record = audit.record.bind(audit)
    vi.spyOn(audit, "record").mockImplementation(async (tx, entry) => {
      if (entry.event === "project.created") {
        throw new Error("the project.created record fails")
      }
      return record(tx, entry)
    })

    await expect(createProject(workspace, "Never committed")).rejects.toThrow(
      "the project.created record fails"
    )

    const left = await db
      .select()
      .from(projects)
      .where(eq(projects.workspaceId, workspace.workspaceId))
    expect(left).toHaveLength(0)
    expect(await eventsIn(workspace.workspaceId)).toHaveLength(0)
  })

  it("commits the Project with exactly one project.created", async () => {
    const workspace = await aWorkspace(db)
    const project = await createProject(workspace, "Committed")

    const events = await eventsIn(workspace.workspaceId)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      event: "project.created",
      actorType: "user",
      actorId: workspace.ownerId,
      payload: { project_id: project.id, name: "Committed" },
    })
  })
})
