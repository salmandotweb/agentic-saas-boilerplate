import { Injectable } from "@nestjs/common"
import {
  and,
  eq,
  getTableColumns,
  gt,
  isNull,
  sql,
  type GetColumnData,
  type SQL,
} from "drizzle-orm"
import type { PgTable } from "drizzle-orm/pg-core"

import { tenantDb } from "../../common/tenant/tenant.storage.js"
import type { Database, Db, TenantDb } from "../../database/database.types.js"
import { InjectDatabase } from "../../database/inject-database.decorator.js"
import {
  type Keyed,
  type Keyset,
  keysetAfter,
  keysetOrder,
  keysetTimestamp,
} from "../../database/keyset.js"
import type { MemberRole } from "../../database/schema/enums.js"
import {
  invitations,
  type InvitationRow,
  members,
  type MemberRow,
  type NewInvitationRow,
  type NewWorkspaceRow,
  users,
  type UserRow,
  workspaces,
  type WorkspaceRow,
} from "../../database/schema/index.js"

/**
 * The kinds of item a flat route addresses by its id alone (ADR-006), and so
 * the kinds `AccessGuard` can scope a request from. Each is a branch of the
 * `acme_private.item_scope` function in the security migration: a new kind
 * is a row here and a branch there, in the same change. `ai_generation`'s
 * branch is `0003_billing_and_ai_generations.sql`'s.
 */
export type ItemKind = "project" | "ai_generation" | "conversation" | "message"

/** Where an item lives: its Workspace, and its Project where it has one. */
export interface ItemScope {
  workspaceId: string
  projectId: string | null
}

export interface MemberWithUser {
  member: MemberRow
  user: UserRow
}

/** An invitation found by its token, with what the landing page shows. */
export interface InvitationLookup {
  invitation: InvitationRow
  workspaceName: string
  workspaceSlug: string
  /** Null once the inviting account is gone (`invited_by` set null). */
  invitedByName: string | null
}

/** A Workspace the User belongs to, with the role they hold in it. */
export interface Membership {
  workspace: WorkspaceRow
  role: MemberRole
}

/**
 * Every query the workspaces module makes. Each reads the tenant scope's
 * transaction (`tenantDb()`), except the root-pool exceptions architecture
 * 02 § Invariants names, which read `root` and say so: step 3's
 * id-to-Workspace lookup (`scopeOf`) and `membershipOf`, the membership list
 * behind `GET /auth/me` and `GET /workspaces`, and the invitation token
 * lookup — each runs before any scope exists — plus account deletion's
 * cross-Workspace reads, on the deletion's own root-pool transaction.
 */
@Injectable()
export class WorkspacesRepository {
  constructor(@InjectDatabase() private readonly root: Database) {}

  /** The scope's transaction (architecture 03 § Repositories). */
  private get db(): TenantDb {
    return tenantDb()
  }

  /**
   * `GET /workspaces`: the User's Workspaces, oldest first, one keyset page.
   * A root-pool read, like the envelope's list (architecture 02).
   */
  async listForUser(
    userId: string,
    page: Keyset
  ): Promise<Keyed<WorkspaceRow>[]> {
    const order = [workspaces.createdAt, workspaces.id]
    return this.root
      .select({
        ...definerColumns(workspaces),
        cursorAt: keysetTimestamp(workspaces.createdAt),
      })
      .from(sql`acme_private.memberships_for(${userId}::uuid) as workspaces`)
      .where(keysetAfter(order, page.after, "asc"))
      .orderBy(...keysetOrder(order, "asc"))
      .limit(page.take)
  }

  async findById(id: string): Promise<WorkspaceRow | null> {
    const [row] = await this.db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, id))
      .limit(1)
    return row ?? null
  }

  /**
   * The Workspaces `userId` owns (`workspaces.owner_id`), oldest first — what
   * stands between an account and its deletion (scope 01). A read across
   * Workspaces on `tx`, the deletion's own root-pool transaction, so it
   * reads what that transaction will act on.
   */
  async listOwnedBy(
    userId: string,
    tx: Db
  ): Promise<Pick<WorkspaceRow, "id" | "name">[]> {
    return tx
      .select({
        id: sql<string>`${workspaces.id}`,
        name: sql<string>`${workspaces.name}`,
      })
      .from(sql`acme_private.owned_workspaces(${userId}::uuid) as workspaces`)
      .orderBy(workspaces.createdAt, workspaces.id)
  }

  /**
   * Every Member row of `userId`, locked for the rest of `tx`, across
   * Workspaces: account deletion removes them all, on its own root-pool
   * transaction, and a role change or removal of the same row waits for it
   * rather than recording a role the deletion then removes.
   */
  async lockMembershipsOf(userId: string, tx: Db): Promise<MemberRow[]> {
    return tx
      .select(definerColumns(members))
      .from(sql`acme_private.lock_memberships(${userId}::uuid) as members`)
      .orderBy(members.workspaceId)
  }

  /**
   * Every Workspace the User is a Member of, oldest first, with their role:
   * the envelope's list behind `GET /auth/me`, a root-pool read.
   */
  async listMembershipsFor(userId: string): Promise<Membership[]> {
    return this.root
      .select({
        workspace: definerColumns(workspaces),
        role: sql<MemberRole>`workspaces.role`,
      })
      .from(sql`acme_private.memberships_for(${userId}::uuid) as workspaces`)
      .orderBy(workspaces.createdAt)
  }

  /**
   * The slugs that start with `prefix` — the only ones a slug built from it
   * can collide with — so only those reach the app. Under the database's
   * default collation `workspaces_slug_key` cannot serve a `LIKE`, so the
   * scan stays until the `text_pattern_ops` index architecture 03 owes. A
   * slug is `[a-z0-9-]`, so the prefix carries no `LIKE` wildcard.
   */
  async takenSlugs(prefix: string): Promise<Set<string>> {
    const rows = await this.db
      .select({ slug: sql<string>`${workspaces.slug}` })
      .from(sql`acme_private.taken_slugs(${prefix}) as workspaces`)
    return new Set(rows.map((row) => row.slug))
  }

  /**
   * The workspace and its founding owner row land together: a workspace with
   * no members is unreachable, so it must never exist even briefly. In a
   * savepoint of the scope's transaction, so a slug another sign-up took
   * first (`workspaces_slug_key`) undoes these two inserts alone and the
   * caller tries another slug in the same transaction.
   */
  async insertWithOwner(
    values: NewWorkspaceRow,
    ownerRole: MemberRole
  ): Promise<WorkspaceRow> {
    return this.db.transaction(async (tx) => {
      const [workspace] = await tx.insert(workspaces).values(values).returning()
      if (!workspace) throw new Error("Insert into workspaces returned no row")
      await tx.insert(members).values({
        workspaceId: workspace.id,
        userId: values.ownerId,
        role: ownerRole,
      })
      return workspace
    })
  }

  async update(
    id: string,
    patch: Partial<Pick<NewWorkspaceRow, "name" | "slug">>
  ): Promise<WorkspaceRow | null> {
    const [row] = await this.db
      .update(workspaces)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(workspaces.id, id))
      .returning()
    return row ?? null
  }

  /**
   * Deletes the Workspace and cascades every tenant row, its audit log
   * included (ADR-009). The audit log's append-only trigger lets that one
   * cascade through only when `app.deleting_workspace_id` names this
   * Workspace, set here for this transaction alone; any other delete that
   * reaches `audit_events` still raises.
   *
   * The row is locked `FOR UPDATE` first — the lock the `DELETE` takes
   * anyway — and `authorize` is handed the `owner_id` read under it (null for
   * a Workspace already gone): a deletion that queued behind a transfer
   * (`lockOwner`) reads the owner the transfer left, and a throw from
   * `authorize` deletes nothing. All of it on the request's transaction, so
   * the setting ends with it.
   */
  async delete(
    id: string,
    authorize: (ownerId: string | null) => void
  ): Promise<void> {
    const tx = this.db
    const [row] = await tx
      .select({ ownerId: workspaces.ownerId })
      .from(workspaces)
      .where(eq(workspaces.id, id))
      .limit(1)
      .for("update")
    authorize(row?.ownerId ?? null)
    // Canonical text form: the trigger compares with `workspace_id::text`,
    // and a path id may arrive in upper case.
    await tx.execute(
      sql`select set_config('app.deleting_workspace_id', ${id}::uuid::text, true)`
    )
    await tx.delete(workspaces).where(eq(workspaces.id, id))
  }

  /**
   * `AccessGuard`'s membership read (architecture 02 § Resolution, step 3),
   * on the root pool: it runs before the request's scope opens, and its
   * answer decides whether one does. Null for a non-Member.
   */
  async membershipOf(
    workspaceId: string,
    userId: string
  ): Promise<MemberRow | null> {
    const [row] = await this.root
      .select(definerColumns(members))
      .from(
        sql`acme_private.membership_for(${workspaceId}::uuid, ${userId}::uuid) as members`
      )
      .limit(1)
    return row ?? null
  }

  /** The Member row, read again inside the scope; null for a non-Member. */
  async findMembership(
    workspaceId: string,
    userId: string
  ): Promise<MemberRow | null> {
    const [row] = await this.db
      .select()
      .from(members)
      .where(
        and(eq(members.workspaceId, workspaceId), eq(members.userId, userId))
      )
      .limit(1)
    return row ?? null
  }

  /** One live Member with their account, or null. */
  async findMemberWithUser(
    workspaceId: string,
    userId: string
  ): Promise<MemberWithUser | null> {
    const [row] = await this.db
      .select({ member: members, user: users })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(
        and(
          eq(members.workspaceId, workspaceId),
          eq(members.userId, userId),
          isNull(users.deletedAt)
        )
      )
      .limit(1)
    return row ?? null
  }

  /** Members in the order they joined, one keyset page. */
  async listMembers(
    workspaceId: string,
    page: Keyset
  ): Promise<Keyed<MemberWithUser>[]> {
    const order = [members.createdAt, members.userId]
    return this.db
      .select({
        member: members,
        user: users,
        cursorAt: keysetTimestamp(members.createdAt),
      })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(
        and(
          eq(members.workspaceId, workspaceId),
          isNull(users.deletedAt),
          keysetAfter(order, page.after, "asc")
        )
      )
      .orderBy(...keysetOrder(order, "asc"))
      .limit(page.take)
  }

  /**
   * The Member row, locked for the rest of the transaction: a role change or
   * a removal reads the role it replaces here, so two concurrent changes to
   * one Member cannot both record the same `from_role`.
   */
  async lockMembership(
    workspaceId: string,
    userId: string
  ): Promise<MemberRow | null> {
    const [row] = await this.db
      .select()
      .from(members)
      .where(
        and(eq(members.workspaceId, workspaceId), eq(members.userId, userId))
      )
      .limit(1)
      .for("update")
    return row ?? null
  }

  /**
   * The Workspace's `owner_id`, with its row held for the rest of the
   * transaction (`FOR NO KEY UPDATE`, as `lockPlan` holds it): a transfer
   * takes it before the Member rows, so a deletion of the Workspace — which
   * locks this row and then cascades into `members` — waits for the transfer
   * rather than meeting its locks in the other order, and then reads the new
   * `owner_id` (`delete`), which refuses the one who handed it over. Null
   * for a Workspace that is gone.
   */
  async lockOwner(workspaceId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ ownerId: workspaces.ownerId })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1)
      .for("no key update")
    return row?.ownerId ?? null
  }

  /** Points `workspaces.owner_id` at `userId`: half of a transfer. */
  async setOwner(workspaceId: string, userId: string): Promise<WorkspaceRow> {
    const [row] = await this.db
      .update(workspaces)
      .set({ ownerId: userId, updatedAt: new Date() })
      .where(eq(workspaces.id, workspaceId))
      .returning()
    if (!row) throw new Error("Update of workspaces returned no row")
    return row
  }

  async setMemberRole(
    workspaceId: string,
    userId: string,
    role: MemberRole
  ): Promise<void> {
    await this.db
      .update(members)
      .set({ role, updatedAt: new Date() })
      .where(
        and(eq(members.workspaceId, workspaceId), eq(members.userId, userId))
      )
  }

  async removeMember(workspaceId: string, userId: string): Promise<void> {
    await this.db
      .delete(members)
      .where(
        and(eq(members.workspaceId, workspaceId), eq(members.userId, userId))
      )
  }

  async countMembersWithRole(
    workspaceId: string,
    role: MemberRole
  ): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(members)
      .where(and(eq(members.workspaceId, workspaceId), eq(members.role, role)))
    return row?.count ?? 0
  }

  async insertInvitation(values: NewInvitationRow): Promise<InvitationRow> {
    const [row] = await this.db.insert(invitations).values(values).returning()
    if (!row) throw new Error("Insert into invitations returned no row")
    return row
  }

  /** Invitations, newest first, one keyset page. */
  async listInvitations(
    workspaceId: string,
    page: Keyset
  ): Promise<Keyed<InvitationRow>[]> {
    const order = [invitations.createdAt, invitations.id]
    return this.db
      .select({
        ...getTableColumns(invitations),
        cursorAt: keysetTimestamp(invitations.createdAt),
      })
      .from(invitations)
      .where(
        and(
          eq(invitations.workspaceId, workspaceId),
          keysetAfter(order, page.after, "desc")
        )
      )
      .orderBy(...keysetOrder(order, "desc"))
      .limit(page.take)
  }

  async findInvitation(
    workspaceId: string,
    id: string
  ): Promise<InvitationRow | null> {
    const [row] = await this.db
      .select()
      .from(invitations)
      .where(
        and(eq(invitations.id, id), eq(invitations.workspaceId, workspaceId))
      )
      .limit(1)
    return row ?? null
  }

  /**
   * The invitation, locked for the rest of the transaction, so an accept or
   * a revoke of it waits until that commits; null for an id that is not
   * there. A renewal reads it again here, under the Workspace row's hold, to
   * decide whether it takes a seat.
   */
  async lockInvitation(
    workspaceId: string,
    id: string
  ): Promise<InvitationRow | null> {
    const [row] = await this.db
      .select()
      .from(invitations)
      .where(
        and(eq(invitations.id, id), eq(invitations.workspaceId, workspaceId))
      )
      .limit(1)
      .for("update")
    return row ?? null
  }

  /**
   * The address's one row that is neither accepted nor revoked — pending or
   * expired — which a re-invite renews rather than duplicates. The partial
   * unique index `invitations_workspace_id_email_pending_key` allows one.
   */
  async findOpenInvitationFor(
    workspaceId: string,
    email: string
  ): Promise<InvitationRow | null> {
    const [row] = await this.db
      .select()
      .from(invitations)
      .where(
        and(
          eq(invitations.workspaceId, workspaceId),
          eq(invitations.email, email),
          isNull(invitations.acceptedAt),
          isNull(invitations.revokedAt)
        )
      )
      .limit(1)
    return row ?? null
  }

  /**
   * Invitations whose derived state is `pending` at `now`: neither accepted
   * nor revoked, and not yet expired. `maxOpenInvitations` caps them, and
   * they are the open invitations a seat counts.
   */
  async countPendingInvitations(
    workspaceId: string,
    now: Date
  ): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(invitations)
      .where(pendingAt(workspaceId, now))
    return row?.count ?? 0
  }

  /**
   * The Workspace's `plan`, with its row held for the rest of the transaction
   * (`FOR NO KEY UPDATE`, which leaves the foreign-key checks of inserts under
   * it free): two writes checking a plan limit in one Workspace take turns,
   * and the second counts only once the first has committed. Null for a
   * Workspace that is gone.
   */
  async lockPlan(workspaceId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ plan: workspaces.plan })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1)
      .for("no key update")
    return row?.plan ?? null
  }

  /**
   * Seats in use (scope 02): the Members the Members list shows plus the
   * invitations pending at `now`, as the open-invitations list derives them.
   * One statement, so it reads one snapshot: an accept that turns an
   * invitation into a Member commits both halves at once and is counted
   * once, before or after.
   */
  async countSeats(workspaceId: string, now: Date): Promise<number> {
    const tx = this.db
    const liveMembers = tx
      .select({ count: sql<number>`count(*)` })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(and(eq(members.workspaceId, workspaceId), isNull(users.deletedAt)))
    const openInvitations = tx
      .select({ count: sql<number>`count(*)` })
      .from(invitations)
      .where(pendingAt(workspaceId, now))
    const { rows } = await tx.execute<{ seats: number }>(
      sql`select ((${liveMembers}) + (${openInvitations}))::int as seats`
    )
    return rows[0]?.seats ?? 0
  }

  /**
   * A new link on the same row: the token and the expiry, and on a re-invite
   * the role and the inviter too. Guarded on the row still being open, so a
   * resend racing an accept or a revoke changes nothing and returns null.
   */
  async reissueInvitation(
    workspaceId: string,
    id: string,
    patch: Pick<NewInvitationRow, "tokenHash" | "expiresAt"> &
      Partial<Pick<NewInvitationRow, "role" | "invitedBy">>
  ): Promise<InvitationRow | null> {
    const [row] = await this.db
      .update(invitations)
      .set({ ...patch, updatedAt: new Date() })
      .where(
        and(
          eq(invitations.id, id),
          eq(invitations.workspaceId, workspaceId),
          isNull(invitations.acceptedAt),
          isNull(invitations.revokedAt)
        )
      )
      .returning()
    return row ?? null
  }

  /** Sets `revoked_at` on a row that is still open; null when it was not. */
  async revokeInvitation(
    workspaceId: string,
    id: string
  ): Promise<InvitationRow | null> {
    const now = new Date()
    const [row] = await this.db
      .update(invitations)
      .set({ revokedAt: now, updatedAt: now })
      .where(
        and(
          eq(invitations.id, id),
          eq(invitations.workspaceId, workspaceId),
          isNull(invitations.acceptedAt),
          isNull(invitations.revokedAt)
        )
      )
      .returning()
    return row ?? null
  }

  /**
   * The invitation behind a token hash, whatever its state, with what the
   * landing page shows beside it. One of the cross-Workspace reads on the
   * request path (architecture 02 § Invariants): the caller is not a Member
   * yet, so there is no scope to read it in, and it runs on the root pool.
   */
  async findInvitationByTokenHash(
    tokenHash: string
  ): Promise<InvitationLookup | null> {
    const [row] = await this.root
      .select({
        invitation: definerColumns(invitations),
        workspaceName: sql<string>`invitations.workspace_name`,
        workspaceSlug: sql<string>`invitations.workspace_slug`,
        invitedByName: sql<string | null>`invitations.invited_by_name`,
      })
      .from(sql`acme_private.invitation_by_hash(${tokenHash}) as invitations`)
      .limit(1)
    return row ?? null
  }

  /**
   * Spends the invitation for `userId`: sets `accepted_at` and `accepted_by`
   * only while the row is still pending under this very token, so a replaced
   * token, a revoke, an expiry or a second accept leaves it untouched and
   * returns null.
   */
  async consumeInvitation(input: {
    id: string
    tokenHash: string
    userId: string
    now: Date
  }): Promise<InvitationRow | null> {
    const [row] = await this.db
      .update(invitations)
      .set({
        acceptedAt: input.now,
        acceptedBy: input.userId,
        updatedAt: input.now,
      })
      .where(
        and(
          eq(invitations.id, input.id),
          eq(invitations.tokenHash, input.tokenHash),
          isNull(invitations.acceptedAt),
          isNull(invitations.revokedAt),
          gt(invitations.expiresAt, input.now)
        )
      )
      .returning()
    return row ?? null
  }

  /**
   * Adds the Member unless they already are one, and returns the role they
   * hold and whether this call added them. An existing row keeps its role:
   * an invitation never changes the role of someone already inside, the
   * `owner` least of all, and nobody joins twice.
   */
  async joinMember(
    workspaceId: string,
    userId: string,
    role: MemberRole
  ): Promise<{ role: MemberRole; joined: boolean }> {
    const db = this.db
    const [inserted] = await db
      .insert(members)
      .values({ workspaceId, userId, role })
      .onConflictDoNothing({ target: [members.workspaceId, members.userId] })
      .returning({ role: members.role })
    if (inserted) return { role: inserted.role, joined: true }
    const [existing] = await db
      .select({ role: members.role })
      .from(members)
      .where(
        and(eq(members.workspaceId, workspaceId), eq(members.userId, userId))
      )
      .limit(1)
    if (!existing) throw new Error("A member row vanished during an accept")
    return { role: existing.role, joined: false }
  }

  /** A current Member whose account uses `email`, case-insensitively. */
  async findMemberByEmail(
    workspaceId: string,
    email: string
  ): Promise<MemberRow | null> {
    const [row] = await this.db
      .select({ member: members })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(
        and(
          eq(members.workspaceId, workspaceId),
          sql`lower(${users.email}) = lower(${email})`,
          isNull(users.deletedAt)
        )
      )
      .limit(1)
    return row?.member ?? null
  }

  /**
   * Holds the live account for the rest of the transaction
   * (`FOR KEY SHARE`), or false when it is deleted. Account deletion locks
   * the row `FOR UPDATE` and removes every Member row in its transaction, so
   * a write that adds a Member or an owner waits here for a deletion in
   * flight and then finds the account gone, rather than landing a
   * membership on it after its memberships were removed (scope 01).
   */
  async holdLiveUser(userId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)))
      .limit(1)
      .for("key share")
    return row !== undefined
  }

  /**
   * `holdLiveUser` for `POST /workspaces`, which also counts what the
   * account owns: the live account held `FOR NO KEY UPDATE`, so two creates
   * by one account take turns and the second counts the Workspace the first
   * made, while a deletion in flight (`FOR UPDATE`) is still waited for and
   * then found. It does not conflict with the `FOR KEY SHARE` a foreign-key
   * check or `holdLiveUser` takes, so a write that only references the
   * account — an accept, a new session — does not wait on it.
   */
  async holdOwner(userId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)))
      .limit(1)
      .for("no key update")
    return row !== undefined
  }

  /**
   * How many Workspaces `userId` owns (`workspaces.owner_id`), across every
   * Workspace: what `maxWorkspacesPerOwner` caps. Read after `holdOwner`.
   */
  async countOwnedBy(userId: string): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(sql`acme_private.owned_workspaces(${userId}::uuid) as workspaces`)
    return row?.count ?? 0
  }

  /**
   * A live account by id: its address for the accept check, its name for
   * the invitation mail.
   */
  async findLiveUser(id: string): Promise<UserRow | null> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(and(eq(users.id, id), isNull(users.deletedAt)))
      .limit(1)
    return row ?? null
  }

  /**
   * The id-to-Workspace lookup `AccessGuard` scopes an item route with
   * (architecture 02 § Resolution, step 3): the item's `workspace_id`, and
   * the Project it hangs off where it has one, read by primary key on the
   * root pool, because no tenant scope exists until this answers. Null for
   * an unknown id; the guard answers that, and a foreign one, `404`.
   */
  async scopeOf(kind: ItemKind, id: string): Promise<ItemScope | null> {
    const rows = await this.scopeRows(kind, id)
    return rows[0] ?? null
  }

  private async scopeRows(kind: ItemKind, id: string): Promise<ItemScope[]> {
    const { rows } = await this.root.execute<{
      workspaceId: string
      projectId: string | null
    }>(sql`
      select workspace_id as "workspaceId", project_id as "projectId"
      from acme_private.item_scope(${kind}, ${id}::uuid)`)
    return rows
  }
}

/** An invitation whose derived state is `pending` at `now`. */
function pendingAt(workspaceId: string, now: Date) {
  return and(
    eq(invitations.workspaceId, workspaceId),
    isNull(invitations.acceptedAt),
    isNull(invitations.revokedAt),
    gt(invitations.expiresAt, now)
  )
}

/** Preserve every column decoder while querying a SECURITY DEFINER table function. */
function definerColumns<T extends PgTable>(table: T) {
  return Object.fromEntries(
    Object.entries(getTableColumns(table)).map(([key, column]) => [
      key,
      sql`${column}`.mapWith(column),
    ])
  ) as {
    [K in keyof T["_"]["columns"]]: SQL<GetColumnData<T["_"]["columns"][K]>>
  }
}
