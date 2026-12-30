import { randomBytes, randomUUID } from "node:crypto"

import type { INestApplication } from "@nestjs/common"
import { Test } from "@nestjs/testing"
import { newUuid } from "@acme/shared/types/ids"
import { and, eq, isNull, sql } from "drizzle-orm"

import { TenantScopes } from "../src/common/tenant/tenant-scopes.js"
import { CoreModule } from "../src/core.module.js"
import type { Database } from "../src/database/database.types.js"
import {
  auditEvents,
  invitations,
  members,
  projects,
  sessions,
  userIdentities,
  users,
  workspaces as workspacesTable,
} from "../src/database/schema/index.js"
import { AuditService } from "../src/modules/audit/audit.service.js"
import { AuthModule } from "../src/modules/auth/auth.module.js"
import { AuthService } from "../src/modules/auth/auth.service.js"
import { hashSecret } from "../src/modules/auth/core/session-token.js"
import { WorkspacesService } from "../src/modules/workspaces/workspaces.service.js"
import {
  anAuditEventIn,
  aProjectIn,
  aWorkspace,
  type BuiltWorkspace,
  waitingBehind,
} from "./builders.js"
import { fixtureDatabase } from "./setup/fixture-database.js"

/**
 * Account deletion's guarantees in SQL (scope 01, "Account settings and
 * deletion"): after `AuthService.deleteAccount`, the `users` row is still
 * there — `deleted_at` set, the address tombstoned, no password — every
 * session is revoked and every Member row gone, and a Project the person
 * created and an audit event they wrote still resolve to their name through
 * `users`. Deleting is one transaction: refused whole for an owner, and
 * rolled back whole when any part of it fails.
 *
 * One module against the same database, no HTTP (architecture 08). Run with
 * `pnpm --filter api test:e2e`.
 */

let app: INestApplication
let db: Database
let auth: AuthService
let audit: AuditService
let workspaces: WorkspacesService
let scopes: TenantScopes

beforeAll(async () => {
  const fixture = await Test.createTestingModule({
    imports: [CoreModule, AuthModule],
  }).compile()
  app = fixture.createNestApplication({ logger: false })
  await app.init()
  db = fixtureDatabase()
  auth = app.get(AuthService)
  audit = app.get(AuditService)
  workspaces = app.get(WorkspacesService)
  scopes = app.get(TenantScopes)
})

afterAll(async () => {
  await app?.close()
})

afterEach(() => {
  vi.restoreAllMocks()
})

interface Colleague {
  userId: string
  email: string
  /** The two Workspaces they are a Member of, neither their own. */
  teams: [BuiltWorkspace, BuiltWorkspace]
  /** A Project they created in the first. */
  projectId: string
  /** The audit event they wrote for it. */
  eventId: string
}

/**
 * Grace, a `member` in one team and a `viewer` in another, owning neither,
 * with two sessions, a linked identity, a Project she created and the
 * `project.created` she wrote for it.
 */
async function aColleague(): Promise<Colleague> {
  const userId = newUuid()
  const email = `grace-${randomUUID()}@example.com`
  await db.insert(users).values({
    id: userId,
    email,
    name: "Grace Hopper",
    avatarUrl: "https://images.example.com/grace.png",
    passwordHash: "$argon2id$v=19$m=19456,t=2,p=1$placeholder",
    emailVerifiedAt: new Date(),
  })
  const teams: [BuiltWorkspace, BuiltWorkspace] = [
    await aWorkspace(db),
    await aWorkspace(db),
  ]
  await db.insert(members).values([
    { workspaceId: teams[0].workspaceId, userId, role: "member" },
    { workspaceId: teams[1].workspaceId, userId, role: "viewer" },
  ])
  const expiresAt = new Date(Date.now() + 86_400_000)
  await db.insert(sessions).values([
    { userId, secretHash: randomUUID(), expiresAt },
    { userId, secretHash: randomUUID(), expiresAt },
  ])
  await db.insert(userIdentities).values({
    userId,
    provider: "github",
    providerUserId: randomUUID(),
    email,
  })
  const projectId = await aProjectIn(db, {
    workspaceId: teams[0].workspaceId,
    name: "Grace's compiler",
    createdBy: userId,
  })
  const eventId = await anAuditEventIn(db, {
    workspaceId: teams[0].workspaceId,
    event: "project.created",
    actorType: "user",
    actorId: userId,
    payload: { project_id: projectId, name: "Grace's compiler" },
  })
  return { userId, email, teams, projectId, eventId }
}

function membershipsOf(userId: string) {
  return db.select().from(members).where(eq(members.userId, userId))
}

describe("AuthService.deleteAccount", () => {
  it("keeps the row, scrubbed, with its name; ends every session; removes every Member row", async () => {
    const colleague = await aColleague()

    await auth.deleteAccount(colleague.userId)

    const [row] = await db
      .select()
      .from(users)
      .where(eq(users.id, colleague.userId))
    expect(row).toMatchObject({
      name: "Grace Hopper",
      email: `deleted-${colleague.userId}@deleted.invalid`,
      avatarUrl: null,
      passwordHash: null,
    })
    expect(row!.deletedAt).toBeInstanceOf(Date)

    const live = await db
      .select()
      .from(sessions)
      .where(
        and(eq(sessions.userId, colleague.userId), isNull(sessions.revokedAt))
      )
    expect(live).toHaveLength(0)
    expect(
      await db
        .select()
        .from(userIdentities)
        .where(eq(userIdentities.userId, colleague.userId))
    ).toHaveLength(0)
    expect(await membershipsOf(colleague.userId)).toHaveLength(0)
  })

  it("writes one member.removed per Workspace left, by the person themself", async () => {
    const colleague = await aColleague()

    await auth.deleteAccount(colleague.userId)

    for (const [team, role] of [
      [colleague.teams[0], "member"],
      [colleague.teams[1], "viewer"],
    ] as const) {
      const removed = await db
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.workspaceId, team.workspaceId),
            eq(auditEvents.event, "member.removed")
          )
        )
      expect(removed).toEqual([
        expect.objectContaining({
          actorType: "user",
          actorId: colleague.userId,
          payload: { user_id: colleague.userId, role },
        }),
      ])
    }
  })

  it("leaves a Project they created and an audit event they wrote resolving to their name through users", async () => {
    const colleague = await aColleague()

    await auth.deleteAccount(colleague.userId)

    const [creator] = await db
      .select({ name: users.name, deletedAt: users.deletedAt })
      .from(projects)
      .innerJoin(users, eq(users.id, projects.createdBy))
      .where(eq(projects.id, colleague.projectId))
    expect(creator).toMatchObject({ name: "Grace Hopper" })
    expect(creator!.deletedAt).toBeInstanceOf(Date)

    const [actor] = await db
      .select({ name: users.name })
      .from(auditEvents)
      .innerJoin(users, eq(users.id, auditEvents.actorId))
      .where(eq(auditEvents.id, colleague.eventId))
    expect(actor).toEqual({ name: "Grace Hopper" })
  })

  it("refuses an account that owns a Workspace as 409, and changes nothing", async () => {
    const { ownerId, workspaceId } = await aWorkspace(db)

    await expect(auth.deleteAccount(ownerId)).rejects.toMatchObject({
      code: "conflict",
    })

    const [row] = await db.select().from(users).where(eq(users.id, ownerId))
    expect(row!.deletedAt).toBeNull()
    expect(await membershipsOf(ownerId)).toEqual([
      expect.objectContaining({ workspaceId, role: "owner" }),
    ])
  })

  it("rolls back whole when a Workspace's event cannot be written", async () => {
    const colleague = await aColleague()
    const record = audit.record.bind(audit)
    let calls = 0
    vi.spyOn(audit, "record").mockImplementation(async (tx, entry) => {
      calls += 1
      if (calls === 2) throw new Error("the second entry fails")
      return record(tx, entry)
    })

    await expect(auth.deleteAccount(colleague.userId)).rejects.toThrow(
      "the second entry fails"
    )

    const [row] = await db
      .select()
      .from(users)
      .where(eq(users.id, colleague.userId))
    expect(row).toMatchObject({ email: colleague.email, deletedAt: null })
    expect(await membershipsOf(colleague.userId)).toHaveLength(2)
    const removed = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.workspaceId, colleague.teams[0].workspaceId),
          eq(auditEvents.event, "member.removed")
        )
      )
    expect(removed).toHaveLength(0)
  })

  it("adds no Member when an invitation is accepted while the account is being deleted", async () => {
    const colleague = await aColleague()
    const team = await aWorkspace(db)
    const token = randomBytes(32).toString("base64url")
    await db.insert(invitations).values({
      workspaceId: team.workspaceId,
      email: colleague.email,
      role: "viewer",
      tokenHash: hashSecret(token),
      expiresAt: new Date(Date.now() + 86_400_000),
      invitedBy: team.ownerId,
    })

    let accepted: Promise<unknown> = Promise.resolve()
    await db.transaction(async (tx) => {
      // The account row held as deletion holds it, then deleted.
      await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, colleague.userId))
        .for("update")
      const { rows } = await tx.execute<{ pid: number }>(
        sql`select pg_backend_pid() as pid`
      )
      accepted = workspaces.acceptInvitation(token, colleague.userId).then(
        () => "joined",
        (error: unknown) => error
      )
      await waitingBehind(db, rows[0]!.pid, 1)
      await tx
        .update(users)
        .set({ deletedAt: new Date() })
        .where(eq(users.id, colleague.userId))
    })

    expect(await accepted).toMatchObject({ code: "unauthenticated" })
    const joined = await db
      .select()
      .from(members)
      .where(
        and(
          eq(members.workspaceId, team.workspaceId),
          eq(members.userId, colleague.userId)
        )
      )
    expect(joined).toHaveLength(0)
  })

  it("creates no Workspace for an account while it is being deleted", async () => {
    const colleague = await aColleague()

    let created: Promise<unknown> = Promise.resolve()
    await db.transaction(async (tx) => {
      // The account row held as deletion holds it, then deleted.
      await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, colleague.userId))
        .for("update")
      const { rows } = await tx.execute<{ pid: number }>(
        sql`select pg_backend_pid() as pid`
      )
      created = workspaces
        .create({ name: "Grace's lab" }, colleague.userId)
        .then(
          () => "created",
          (error: unknown) => error
        )
      await waitingBehind(db, rows[0]!.pid, 1)
      await tx
        .update(users)
        .set({ deletedAt: new Date() })
        .where(eq(users.id, colleague.userId))
    })

    expect(await created).toMatchObject({ code: "unauthenticated" })
    expect(
      await db
        .select()
        .from(workspacesTable)
        .where(eq(workspacesTable.ownerId, colleague.userId))
    ).toHaveLength(0)
    const roles = (await membershipsOf(colleague.userId)).map((m) => m.role)
    expect(roles.sort()).toEqual(["member", "viewer"])
  })

  it("hands no Workspace to an account while it is being deleted", async () => {
    const colleague = await aColleague()
    const [team] = colleague.teams

    let transferred: Promise<unknown> = Promise.resolve()
    await db.transaction(async (tx) => {
      // The account row held as deletion holds it, then deleted with its
      // Member rows, as `deleteAccount` does.
      await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, colleague.userId))
        .for("update")
      const { rows } = await tx.execute<{ pid: number }>(
        sql`select pg_backend_pid() as pid`
      )
      // In the tenant scope `POST /workspaces/:workspaceId/transfer` opens.
      transferred = scopes
        .run({ workspaceId: team.workspaceId }, () =>
          workspaces.transferOwnership(
            team.workspaceId,
            team.ownerId,
            colleague.userId
          )
        )
        .then(
          () => "transferred",
          (error: unknown) => error
        )
      await waitingBehind(db, rows[0]!.pid, 1)
      await tx.delete(members).where(eq(members.userId, colleague.userId))
      await tx
        .update(users)
        .set({ deletedAt: new Date() })
        .where(eq(users.id, colleague.userId))
    })

    // The transfer waited on the account's row rather than holding a Member
    // row the deletion needed, so neither deadlocked and it found no Member.
    expect(await transferred).toMatchObject({ code: "not_found" })
    const [workspace] = await db
      .select({ ownerId: workspacesTable.ownerId })
      .from(workspacesTable)
      .where(eq(workspacesTable.id, team.workspaceId))
    expect(workspace?.ownerId).toBe(team.ownerId)
    const [owner] = await db
      .select({ role: members.role })
      .from(members)
      .where(
        and(
          eq(members.workspaceId, team.workspaceId),
          eq(members.userId, team.ownerId)
        )
      )
    expect(owner?.role).toBe("owner")
  })

  it("refuses an account already deleted as signed out", async () => {
    const colleague = await aColleague()
    await auth.deleteAccount(colleague.userId)
    await expect(auth.deleteAccount(colleague.userId)).rejects.toMatchObject({
      code: "unauthenticated",
    })
  })
})
