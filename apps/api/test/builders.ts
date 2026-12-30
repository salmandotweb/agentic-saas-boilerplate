import { randomUUID } from "node:crypto"

import { getQueueToken } from "@nestjs/bullmq"
import type { INestApplication } from "@nestjs/common"
import type { AuditEvent, Plan } from "@acme/shared/constants/enums"
import type { ServiceTokenScope } from "@acme/shared/schemas"
import { ID_PREFIXES, idToUuid, isId, newUuid } from "@acme/shared/types/ids"
import { eq, sql } from "drizzle-orm"
import type { MockInstance } from "vitest"

import type { Database } from "../src/database/database.types.js"
import type { ActorType } from "../src/database/schema/enums.js"
import {
  auditEvents,
  members,
  projects,
  serviceTokens,
  users,
  workspaces,
} from "../src/database/schema/index.js"
import { issueServiceToken } from "../src/modules/auth/core/service-token.js"
import type { MailQueue } from "../src/modules/mail/mail.service.js"
import type { SendMailJobData } from "../src/modules/mail/send-mail.job.js"
import { QUEUES } from "../src/queue/queue.constants.js"

/**
 * Builders for the integration and e2e suites (architecture 08 § Fixtures
 * and seed). Each makes the field a test cares about explicit at the call
 * site and defaults the rest, writing straight to the database so a test
 * reads as its scenario rather than as setup.
 */

export interface BuiltWorkspace {
  workspaceId: string
  ownerId: string
}

/**
 * A Workspace with its `owner`, the smallest tenant a row can hang off. The
 * owner's address is confirmed, as it is by the time a real owner invites
 * anyone (`email_unverified`); `verified: false` builds one whose is not.
 */
export async function aWorkspace(
  db: Database,
  options: { verified?: boolean } = {}
): Promise<BuiltWorkspace> {
  const ownerId = newUuid()
  const workspaceId = newUuid()
  const suffix = randomUUID().slice(0, 8)
  await db.insert(users).values({
    id: ownerId,
    email: `builder-${suffix}@example.com`,
    name: "Builder Owner",
    emailVerifiedAt: options.verified === false ? null : new Date(),
  })
  await db.insert(workspaces).values({
    id: workspaceId,
    name: "Builder workspace",
    slug: `builder-${suffix}`,
    ownerId,
  })
  await db
    .insert(members)
    .values({ workspaceId, userId: ownerId, role: "owner" })
  return { workspaceId, ownerId }
}

/**
 * A Project in a Workspace (scope 03), named `name` unless a test cares,
 * with no audit row: what a test needs when the Project is the scenery and
 * not the change under test. Returns the Project's id.
 */
export async function aProjectIn(
  db: Database,
  input: { workspaceId: string; name?: string; createdBy?: string | null }
): Promise<string> {
  const suffix = randomUUID().slice(0, 8)
  const [project] = await db
    .insert(projects)
    .values({
      workspaceId: input.workspaceId,
      name: input.name ?? `Builder project ${suffix}`,
      slug: `builder-${suffix}`,
      createdBy: input.createdBy ?? null,
    })
    .returning({ id: projects.id })
  return project!.id
}

/**
 * One `audit_events` row, written as the owner writes it rather than
 * through `AuditService`: for a test that needs history at a moment of its
 * choosing (`createdAt`), or by an actor no route acts as (the `system`).
 * An `event` a test does not name is `project.created`. Returns its id.
 */
export async function anAuditEventIn(
  db: Database,
  input: {
    workspaceId: string
    event?: AuditEvent
    actorType?: ActorType
    actorId?: string | null
    payload?: Record<string, unknown>
    createdAt?: Date
  }
): Promise<string> {
  const actorType = input.actorType ?? "system"
  const [row] = await db
    .insert(auditEvents)
    .values({
      workspaceId: input.workspaceId,
      event: input.event ?? "project.created",
      actorType,
      actorId: actorType === "system" ? null : (input.actorId ?? null),
      payload: input.payload ?? {},
      ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    })
    .returning({ id: auditEvents.id })
  return row!.id
}

/**
 * A live Workspace service token with `scopes`, issued as the create route
 * issues one — only the secret's hash stored — but whatever the plan says,
 * for a test about what a token may do rather than about who may make one.
 * Returns its id and the `acme_tok_…` secret a caller sends as a bearer.
 */
export async function aServiceTokenIn(
  db: Database,
  input: {
    workspaceId: string
    createdBy: string
    scopes: ServiceTokenScope[]
    name?: string
  }
): Promise<{ id: string; token: string }> {
  const issued = issueServiceToken(input.workspaceId)
  const [row] = await db
    .insert(serviceTokens)
    .values({
      workspaceId: input.workspaceId,
      name: input.name ?? "Builder token",
      secretHash: issued.hash,
      scopes: input.scopes,
      createdBy: input.createdBy,
      expiresAt: new Date(Date.now() + 86_400_000),
    })
    .returning({ id: serviceTokens.id })
  return { id: row!.id, token: issued.secret }
}

/**
 * The UUID behind a wire id (`ws_…`, `usr_…`; ADR-004), whatever its prefix,
 * for a test that reads the row an API response named. The prefix is found
 * among `ID_PREFIXES` by `isId`, so nothing here takes an id apart by hand
 * (scope 10, Identifiers).
 */
export function uuidOf(wireId: string): string {
  const prefix = Object.values(ID_PREFIXES).find((candidate) =>
    isId(wireId, candidate)
  )
  if (!prefix) throw new Error(`${wireId} is not a wire id`)
  return idToUuid(wireId, prefix)
}

/**
 * Confirms a signed-up account's email, as following its `verify-email` link
 * does (`users.email_verified_at`), but with no `welcome` queued: what a
 * test needs before a federated sign-in may find the account by its address,
 * or before the account may invite anyone (`email_unverified`).
 * `auth.e2e-spec.ts` proves the link itself.
 */
export async function verifyEmail(db: Database, userId: string): Promise<void> {
  await db
    .update(users)
    .set({ emailVerifiedAt: new Date() })
    .where(eq(users.id, userId))
}

/**
 * Puts a Workspace on `plan` (`workspaces.plan`, scope 06). No route changes
 * a plan until billing does, so a test that needs Pro's limits or features
 * sets it here.
 */
export async function onPlan(
  db: Database,
  workspaceId: string,
  plan: Plan
): Promise<void> {
  await db
    .update(workspaces)
    .set({ plan })
    .where(eq(workspaces.id, workspaceId))
}

/**
 * Resolves once `count` backends wait on locks the backend `holder` holds,
 * directly or in line behind another waiter — how a race test knows the
 * calls it started have reached the row its own transaction is holding,
 * before it lets that transaction commit. A second waiter on one row waits
 * on the first, not on the holder, which is why the line counts.
 */
export async function waitingBehind(
  db: Database,
  holder: number,
  count: number
): Promise<void> {
  const deadline = Date.now() + 3_000
  for (;;) {
    const { rows } = await db.execute<{ waiting: number }>(sql`
      with recursive behind(pid) as (
        select pid from pg_stat_activity
        where ${holder}::int = any(pg_blocking_pids(pid))
        union
        select activity.pid from pg_stat_activity activity
        join behind on behind.pid = any(pg_blocking_pids(activity.pid))
      )
      select count(*)::int as waiting from behind`)
    if ((rows[0]?.waiting ?? 0) >= count) return
    if (Date.now() > deadline) {
      throw new Error(`${count} backend(s) never waited on backend ${holder}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

/**
 * The `mail` queue's `add`, observed and not replaced: what a test reads as
 * "a mail was queued" is the job reaching the queue, which happens only
 * once the transaction that caused it commits (`afterTenantCommit`, or the
 * auth module's root-pool exemption; architecture 06 § Invariants).
 */
export function spyOnMailQueue(
  app: INestApplication
): MockInstance<MailQueue["add"]> {
  return vi.spyOn(app.get<MailQueue>(getQueueToken(QUEUES.MAIL)), "add")
}

/** The mails a `spyOnMailQueue` spy saw queued to `email`, oldest first. */
export function mailQueuedTo(
  spy: MockInstance<MailQueue["add"]>,
  email: string,
  template?: string
): SendMailJobData[] {
  return spy.mock.calls
    .map(([, mail]) => mail)
    .filter(
      (mail) =>
        mail.to.includes(email) &&
        (template === undefined || mail.template === template)
    )
}
