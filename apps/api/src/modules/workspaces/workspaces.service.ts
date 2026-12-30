import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import {
  type InvitationState,
  invitationState,
} from "@acme/shared/constants/derived-state"
import type { Plan } from "@acme/shared/constants/enums"
import {
  type Feature,
  hasFeature,
  withinLimit,
} from "@acme/shared/constants/plans"
import { newUuid } from "@acme/shared/types/ids"

import { apiConfig } from "../../common/api.config.js"
import {
  CursorCodec,
  type PageRequest,
  type Paged,
} from "../../common/http/cursor.js"
import { Problems } from "../../common/problems/problem.exception.js"
import { TenantScopes } from "../../common/tenant/tenant-scopes.js"
import { tenantDb } from "../../common/tenant/tenant.storage.js"
import type { Env } from "../../config/env.js"
import type { Db, TenantDb } from "../../database/database.types.js"
import { isUniqueViolation, pgErrorOf } from "../../database/pg-errors.js"
import type { MemberRole } from "../../database/schema/enums.js"
import type {
  InvitationRow,
  MemberRow,
  NewInvitationRow,
  WorkspaceRow,
} from "../../database/schema/index.js"
import { generateSecret, hashSecret } from "../auth/core/session-token.js"
import {
  PREFERENCES_WRITER,
  type PreferencesWriter,
} from "../auth/preferences-writer.js"
import { AuditService } from "../audit/audit.service.js"
import { MailService } from "../mail/mail.service.js"
import {
  atLeast,
  can,
  canAssignRole,
  DEFAULT_INVITE_ROLE,
  FOUNDING_ROLE,
  type Permission,
} from "./core/roles.js"
import {
  invitationExpiry,
  invitationUrl,
  isInvitationToken,
  isSameAddress,
  maskEmail,
} from "./core/invitation.js"
import {
  type HeldLimit,
  limitOf,
  planLimitDetail,
  planOf,
  upgradeFor,
} from "./core/plan-limits.js"
import {
  isReservedWorkspaceSlug,
  isValidSlug,
  SLUG_MAX_LENGTH,
  SLUG_TAIL_ROOM,
  slugify,
  uniqueSlug,
} from "./core/slug.js"
import { workspacesConfig } from "./workspaces.config.js"
import {
  type InvitationLookup,
  type ItemKind,
  type ItemScope,
  type MemberWithUser,
  WorkspacesRepository,
} from "./workspaces.repository.js"

/** How many slugs a new Workspace tries before a race is reported. */
const SLUG_ATTEMPTS = 5

/** An unknown token, or one a resend replaced: the same answer either way. */
const NO_SUCH_LINK = "This invitation link does not exist or was replaced."

const NO_SUCH_INVITATION = "No invitation with that id in this workspace."

/** Why a link that did exist can no longer be accepted. */
const NOT_PENDING: Record<Exclude<InvitationState, "pending">, string> = {
  accepted: "This invitation has already been accepted.",
  revoked: "This invitation was revoked. Ask whoever sent it for a new one.",
  expired: "This invitation has expired. Ask whoever sent it to resend it.",
}

/** A resend, revoke or expiry landed between the read and the write. */
const NOT_PENDING_ANY_MORE = "This invitation is no longer open."

const INVITATION_MOVED =
  "That invitation changed while this request was sending it. Try again."

const NOT_A_MEMBER = "That person is not a member of this workspace."

/**
 * What the `owner` becomes on handing the Workspace over (scope 02): still
 * able to run it day to day, no longer able to delete it or move it again.
 */
const TRANSFERRED_OWNER_ROLE: MemberRole = "admin"

/** A Workspace the User belongs to, with the role they hold there. */
export interface WorkspaceMembership {
  workspace: Workspace
  role: MemberRole
}

export interface Workspace {
  id: string
  name: string
  slug: string
  plan: string
  ownerId: string
  createdAt: Date
  updatedAt: Date
}

export interface Member {
  workspaceId: string
  userId: string
  role: MemberRole
  name: string
  email: string
  avatarUrl: string | null
  createdAt: Date
}

export interface Invitation {
  id: string
  workspaceId: string
  email: string
  role: MemberRole
  /** Derived by `invitationState()`; the table stores no state. */
  state: InvitationState
  invitedBy: string | null
  expiresAt: Date
  acceptedAt: Date | null
  revokedAt: Date | null
  createdAt: Date
}

/** `GET /invitations/:token`: what the landing page shows. */
export interface InvitationPreview {
  workspaceName: string
  workspaceSlug: string
  invitedByName: string | null
  maskedEmail: string
  role: MemberRole
  state: InvitationState
  expiresAt: Date
}

/** `POST /invitations/:token/accept`: the Workspace joined and the role held. */
export interface AcceptedInvitation {
  workspaceId: string
  workspaceName: string
  workspaceSlug: string
  role: MemberRole
}

function toWorkspace(row: WorkspaceRow): Workspace {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    plan: row.plan,
    ownerId: row.ownerId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function toMember({ member, user }: MemberWithUser): Member {
  return {
    workspaceId: member.workspaceId,
    userId: member.userId,
    role: member.role,
    name: user.name,
    email: user.email,
    avatarUrl: user.avatarUrl,
    createdAt: member.createdAt,
  }
}

function toInvitation(row: InvitationRow, now: Date): Invitation {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    email: row.email,
    role: row.role,
    state: invitationState(row, now),
    invitedBy: row.invitedBy,
    expiresAt: row.expiresAt,
    acceptedAt: row.acceptedAt,
    revokedAt: row.revokedAt,
    createdAt: row.createdAt,
  }
}

/**
 * Workspaces and their Members (scope 02).
 *
 * Exported because the access guard resolves the caller's membership here on
 * every workspace-scoped route, and because every other module asks this one
 * "may this member do that?" rather than keeping its own copy of the rules.
 */
@Injectable()
export class WorkspacesService {
  private readonly logger = new Logger(WorkspacesService.name)
  /** The web origin every emailed link opens (`APP_URL`). */
  private readonly appUrl: string

  constructor(
    private readonly repository: WorkspacesRepository,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    @Inject(PREFERENCES_WRITER) private readonly preferences: PreferencesWriter,
    private readonly cursors: CursorCodec,
    private readonly scopes: TenantScopes,
    config: ConfigService<Env, true>
  ) {
    this.appUrl = config.get("APP_URL", { infer: true })
  }

  /** `GET /workspaces`: the caller's Workspaces, oldest first. */
  async listForUser(
    userId: string,
    page: PageRequest
  ): Promise<Paged<Workspace>> {
    const { rows, nextCursor } = await this.cursors.read(
      ["workspaces", userId],
      page,
      (keyset) => this.repository.listForUser(userId, keyset),
      (row) => [row.cursorAt, row.id]
    )
    return { items: rows.map(toWorkspace), nextCursor }
  }

  /**
   * Where an item a flat route names lives (architecture 02 § Resolution,
   * step 3): `AccessGuard`'s id-to-Workspace lookup, on the root pool because
   * no scope exists until it answers. Null for an unknown id.
   */
  async scopeOf(kind: ItemKind, id: string): Promise<ItemScope | null> {
    return this.repository.scopeOf(kind, id)
  }

  /** The User's Workspaces with their role in each: the envelope's list. */
  async listMemberships(userId: string): Promise<WorkspaceMembership[]> {
    const rows = await this.repository.listMembershipsFor(userId)
    return rows.map((row) => ({
      workspace: toWorkspace(row.workspace),
      role: row.role,
    }))
  }

  /**
   * Opens the tenant scope a new Workspace is created in (`TenantScopes`)
   * and hands `fn` the id the Workspace will have — minted first, so the rows
   * that create it already carry `app.workspace_id` — with the scope's
   * transaction for the auth repository, which takes its handle as an
   * argument: sign-up writes its User there before calling `createHome`.
   * Neither sign-up nor `POST /workspaces` names a Workspace
   * the guard could scope, so the scope is theirs, at the `mutation`
   * statement timeout, and whatever `fn` leaves to `afterTenantCommit` runs
   * once it commits.
   */
  async inNewWorkspace<T>(
    fn: (tx: TenantDb, workspaceId: string) => Promise<T>
  ): Promise<T> {
    const workspaceId = newUuid()
    return this.scopes.run(
      { workspaceId, statementTimeoutMs: apiConfig.statementTimeouts.mutation },
      () => fn(tenantDb(), workspaceId)
    )
  }

  /**
   * Everything a new Workspace starts with: the Workspace with its `owner`
   * Member and that Member's `member.joined` audit event, in the scope
   * `inNewWorkspace` opened — so a failure anywhere, the audit write
   * included, leaves none of it. Seed your product's starting rows here.
   */
  async createHome(input: {
    id: string
    name: string
    slug?: string
    ownerId: string
  }): Promise<Workspace> {
    // Two sign-ups can pick the same free slug at once — two Adas both get
    // `adas-workspace` — and the unique index decides between them. The
    // insert runs in a savepoint, so the loser takes another slug rather
    // than failing its sign-up.
    const lost = new Set<string>()
    let row: WorkspaceRow | undefined
    for (let attempt = 1; !row; attempt += 1) {
      const slug = await this.resolveSlug(
        input.slug ?? input.name,
        lost,
        input.slug === undefined
      )
      try {
        row = await this.repository.insertWithOwner(
          {
            id: input.id,
            name: input.name.trim(),
            slug,
            ownerId: input.ownerId,
          },
          FOUNDING_ROLE
        )
      } catch (error) {
        const slugTaken =
          isUniqueViolation(error) &&
          pgErrorOf(error)?.constraint === "workspaces_slug_key"
        if (!slugTaken || attempt === SLUG_ATTEMPTS) throw error
        lost.add(slug)
      }
    }
    await this.audit.record(tenantDb(), {
      workspaceId: row.id,
      event: "member.joined",
      actorType: "user",
      actorId: input.ownerId,
      payload: { user_id: input.ownerId, role: FOUNDING_ROLE },
    })
    return toWorkspace(row)
  }

  /** `GET /workspaces/:workspaceId`: the Workspace, to any Member. */
  async getFor(workspaceId: string, userId: string): Promise<Workspace> {
    await this.requirePermission(workspaceId, userId, "workspace:read")
    return this.get(workspaceId)
  }

  async get(workspaceId: string): Promise<Workspace> {
    const row = await this.repository.findById(workspaceId)
    if (!row) throw new NotFoundException("Workspace not found.")
    return toWorkspace(row)
  }

  /**
   * `403 feature_not_available` unless the Workspace's plan includes
   * `feature` (`PLAN_FEATURES`). Read inside the scope's transaction; the
   * web hides what the envelope's `features` does not list, and this is
   * what makes that more than a hint.
   */
  async assertFeature(workspaceId: string, feature: Feature): Promise<void> {
    const plan = planOf((await this.get(workspaceId)).plan)
    if (hasFeature(plan, feature)) return
    throw Problems.featureNotAvailable(
      `The ${plan.charAt(0).toUpperCase()}${plan.slice(1)} plan does not include this. Upgrade to use it.`
    )
  }

  /**
   * The guard's entry point: null means "not a member", which reads as 404.
   * A root-pool read (architecture 02 § Invariants), because it runs before
   * the request's scope opens; inside a scope, `findMembership`.
   */
  async membershipOf(
    workspaceId: string,
    userId: string
  ): Promise<MemberRow | null> {
    return this.repository.membershipOf(workspaceId, userId)
  }

  /** The caller's Member row, read inside the scope's transaction. */
  async findMembership(
    workspaceId: string,
    userId: string
  ): Promise<MemberRow | null> {
    return this.repository.findMembership(workspaceId, userId)
  }

  /**
   * Throws unless the caller holds `permission` in this workspace, reading
   * the Member row again inside the scope's transaction.
   */
  async requirePermission(
    workspaceId: string,
    userId: string,
    permission: Permission
  ): Promise<MemberRole> {
    const membership = await this.findMembership(workspaceId, userId)
    if (!membership) throw new NotFoundException("Workspace not found.")
    if (!can(membership.role, permission)) {
      throw new ForbiddenException(
        `Your role (${membership.role}) cannot ${permission.replace(":", " ")}.`
      )
    }
    return membership.role
  }

  /**
   * Refuses one more of a limit on what the Workspace holds when its plan
   * has no room for it (scope 06): `403 plan_limit_reached`
   * through `Problems.planLimit`, naming the limit, the count and the plan
   * that lifts it. Call it inside the transaction that then writes the new
   * row — the request's own. It holds the Workspace row for the rest of that
   * transaction before `count` runs, so two writes against one limit take
   * turns and neither counts before the other commits; `count` reads, in
   * the same transaction, what the write would add to. An unlimited plan is
   * not counted at all.
   */
  async assertWithinPlan(
    workspaceId: string,
    key: HeldLimit,
    count: () => Promise<number>
  ): Promise<void> {
    const plan = await this.holdPlan(workspaceId)
    await this.refuseUnlessRoom(plan, key, count)
  }

  /**
   * The Workspace's plan, with its row held for the rest of the scope's
   * transaction (`lockPlan`): another write checking a limit here waits
   * until this one commits.
   */
  private async holdPlan(workspaceId: string): Promise<Plan> {
    const stored = await this.repository.lockPlan(workspaceId)
    if (stored === null) throw Problems.notFound("Workspace not found.")
    return planOf(stored)
  }

  /** `403 plan_limit_reached` unless one more of `key` fits under `plan`. */
  private async refuseUnlessRoom(
    plan: Plan,
    key: HeldLimit,
    count: () => Promise<number>
  ): Promise<void> {
    const value = limitOf(plan, key)
    if (value === null) return
    const current = await count()
    if (withinLimit(value, current)) return
    const upgradePath = upgradeFor(plan, key, current)
    throw Problems.planLimit(
      { key, value },
      current,
      upgradePath,
      planLimitDetail(plan, key, value, current, upgradePath)
    )
  }

  /**
   * `POST /workspaces`: a further Workspace, created the same way sign-up's
   * is (architecture 02), with whatever `createHome` seeds, in the same
   * transaction.
   * An account that already owns `maxWorkspacesPerOwner` is refused with
   * `409` — not a plan limit, an abuse one (architecture 07) — counted with
   * the account's row held, so two creates racing for the last one take
   * turns and one of them is refused.
   */
  async create(
    input: { name: string; slug?: string },
    ownerId: string
  ): Promise<Workspace> {
    const workspace = await this.inNewWorkspace(async (_tx, id) => {
      // An account being deleted never comes out of it owning a Workspace.
      if (!(await this.repository.holdOwner(ownerId))) {
        throw Problems.unauthenticated("Sign in to continue.")
      }
      const max = workspacesConfig.maxWorkspacesPerOwner
      if ((await this.repository.countOwnedBy(ownerId)) >= max) {
        throw Problems.conflict(
          `You already own ${max} workspaces. Delete one, or transfer it to another member, before creating another.`
        )
      }
      return this.createHome({ id, ...input, ownerId })
    })
    this.logger.log(
      { workspace_id: workspace.id, slug: workspace.slug },
      "Created workspace"
    )
    return workspace
  }

  async update(
    workspaceId: string,
    userId: string,
    patch: { name?: string; slug?: string }
  ): Promise<Workspace> {
    await this.requirePermission(workspaceId, userId, "workspace:update")

    const next: { name?: string; slug?: string } = {}
    if (patch.name !== undefined) next.name = patch.name.trim()
    if (patch.slug !== undefined) next.slug = await this.resolveSlug(patch.slug)

    const row = await this.repository.update(workspaceId, next)
    if (!row) throw new NotFoundException("Workspace not found.")
    return toWorkspace(row)
  }

  /**
   * `DELETE /workspaces/:workspaceId`: the `owner`'s alone. The
   * check before it reads what is committed, so ownership is read again in
   * the deleting transaction, under the Workspace row's lock: a delete that
   * queued behind the same owner's transfer finds them an `admin` and is
   * `403`, as the second of two racing transfers is, and deletes nothing.
   */
  async remove(workspaceId: string, userId: string): Promise<void> {
    await this.requirePermission(workspaceId, userId, "workspace:delete")
    await this.repository.delete(workspaceId, (ownerId) => {
      if (ownerId === null) throw Problems.notFound("Workspace not found.")
      if (ownerId !== userId) {
        throw Problems.forbidden(
          "Only the workspace's owner can delete it, and you no longer own it."
        )
      }
    })
    this.logger.warn({ workspace_id: workspaceId }, "Deleted workspace")
  }

  /** Members in the order they joined. */
  async listMembers(
    workspaceId: string,
    userId: string,
    page: PageRequest
  ): Promise<Paged<Member>> {
    await this.requirePermission(workspaceId, userId, "workspace:read")
    const { rows, nextCursor } = await this.cursors.read(
      ["members", workspaceId],
      page,
      (keyset) => this.repository.listMembers(workspaceId, keyset),
      (row) => [row.cursorAt, row.member.userId]
    )
    return { items: rows.map(toMember), nextCursor }
  }

  /**
   * Invites by email. Always an invitation: an address that
   * already has an account gets the same link as anyone else and joins only
   * by accepting it. Re-inviting an address whose invitation is pending or
   * expired sends a new link on the same row, for the role asked for now,
   * and returns that row; inviting a current Member is `409`. A new
   * invitation, or a renewed expired one, takes a seat, so past `seats` it is
   * `403 plan_limit_reached`. The token is only ever stored hashed. Either
   * way the write and its `member.invited` commit together in the request's
   * transaction, and the mail is queued only once they have
   * (`afterTenantCommit`), so a rolled-back invite leaves no job. A caller
   * whose own address is unconfirmed is `403 email_unverified`
   * (`requireConfirmedInviter`) once the role checks pass, before the
   * invitee is looked up or anything is written.
   */
  async invite(
    workspaceId: string,
    userId: string,
    input: { email: string; role?: MemberRole }
  ): Promise<Invitation> {
    const actorRole = await this.requirePermission(
      workspaceId,
      userId,
      "member:invite"
    )
    const role = input.role ?? DEFAULT_INVITE_ROLE
    if (!canAssignRole(actorRole, role)) {
      throw new ForbiddenException(
        `A ${actorRole} cannot invite someone as ${role}.`
      )
    }
    await this.requireConfirmedInviter(userId)

    const email = input.email.trim().toLowerCase()
    if (await this.repository.findMemberByEmail(workspaceId, email)) {
      throw Problems.conflict("That person is already a member.")
    }

    const now = new Date()
    const open = await this.repository.findOpenInvitationFor(workspaceId, email)

    const { secret, hash } = generateSecret(
      workspacesConfig.invitationSecretBytes
    )
    const issued = {
      tokenHash: hash,
      expiresAt: invitationExpiry(now),
      role,
      invitedBy: userId,
    }
    await this.assertInvitationRoom(workspaceId, open?.id ?? null)
    let row: InvitationRow
    if (open) {
      const renewed = await this.repository.reissueInvitation(
        workspaceId,
        open.id,
        issued
      )
      if (!renewed) throw Problems.conflict(INVITATION_MOVED)
      row = renewed
    } else {
      row = await this.insertInvitation({ workspaceId, email, ...issued })
    }
    // The invitation's id and role, never its address (ADR-009).
    await this.audit.record(tenantDb(), {
      workspaceId,
      event: "member.invited",
      actorType: "user",
      actorId: userId,
      payload: { invitation_id: row.id, role: row.role },
    })

    await this.sendInvitation(row, secret)
    return toInvitation(row, now)
  }

  /** Invitations, newest first, each with its derived state. */
  async listInvitations(
    workspaceId: string,
    userId: string,
    page: PageRequest
  ): Promise<Paged<Invitation>> {
    await this.requirePermission(workspaceId, userId, "member:invite")
    const { rows, nextCursor } = await this.cursors.read(
      ["invitations", workspaceId],
      page,
      (keyset) => this.repository.listInvitations(workspaceId, keyset),
      (row) => [row.cursorAt, row.id]
    )
    const now = new Date()
    return { items: rows.map((row) => toInvitation(row, now)), nextCursor }
  }

  /**
   * `POST …/invitations/:invitationId/resend`: a new token and
   * expiry on the same row, so the link sent before stops working at once.
   * A pending or expired invitation can be resent; an accepted or revoked
   * one is `409`, and an expired one takes a seat again, so past `seats` it
   * is `403 plan_limit_reached`. Like a revoke, it writes nothing to the
   * audit log (scope 04). It mails a link as an invite does, so a caller
   * whose own address is unconfirmed is `403 email_unverified` first.
   */
  async resendInvitation(
    workspaceId: string,
    userId: string,
    invitationId: string
  ): Promise<Invitation> {
    await this.requirePermission(workspaceId, userId, "member:invite")
    await this.requireConfirmedInviter(userId)
    const now = new Date()
    const row = await this.repository.findInvitation(workspaceId, invitationId)
    if (!row) throw Problems.notFound(NO_SUCH_INVITATION)
    const state = invitationState(row, now)
    if (state === "accepted") {
      throw Problems.conflict("That invitation was already accepted.")
    }
    if (state === "revoked") {
      throw Problems.conflict("That invitation was revoked. Send a new one.")
    }
    const { secret, hash } = generateSecret(
      workspacesConfig.invitationSecretBytes
    )
    await this.assertInvitationRoom(workspaceId, row.id)
    const renewed = await this.repository.reissueInvitation(
      workspaceId,
      row.id,
      { tokenHash: hash, expiresAt: invitationExpiry(now) }
    )
    if (!renewed) throw Problems.conflict(INVITATION_MOVED)

    await this.sendInvitation(renewed, secret)
    return toInvitation(renewed, now)
  }

  /**
   * Takes an open invitation back: its link stops working, and the address
   * and the seat it held are free for a new one.
   * Revoking twice is harmless. An accepted invitation is `409`: its Member
   * is removed, not revoked.
   */
  async revokeInvitation(
    workspaceId: string,
    userId: string,
    invitationId: string
  ): Promise<void> {
    await this.requirePermission(workspaceId, userId, "member:invite")
    const row = await this.repository.findInvitation(workspaceId, invitationId)
    if (!row) throw Problems.notFound(NO_SUCH_INVITATION)
    // The guarded write loses to an accept or a revoke that landed after the
    // read, and the row is read again to tell which.
    const settled =
      row.acceptedAt || row.revokedAt
        ? row
        : ((await this.repository.revokeInvitation(workspaceId, row.id)) ??
          (await this.repository.findInvitation(workspaceId, row.id)))
    if (settled?.acceptedAt && !settled.revokedAt) {
      throw Problems.conflict(
        "That invitation was already accepted. Remove the member instead."
      )
    }
  }

  /**
   * `GET /invitations/:token`: what the landing page shows before anyone
   * signs in — the Workspace, who sent it, the masked address and the state
   * derived by `invitationState()`, for a revoked, expired or accepted
   * invitation too. An unknown token, or one a resend replaced, is `404`.
   */
  async previewInvitation(token: string): Promise<InvitationPreview> {
    const found = await this.findByToken(token)
    const { invitation } = found
    return {
      workspaceName: found.workspaceName,
      workspaceSlug: found.workspaceSlug,
      invitedByName: found.invitedByName,
      maskedEmail: maskEmail(invitation.email),
      role: invitation.role,
      state: invitationState(invitation),
      expiresAt: invitation.expiresAt,
    }
  }

  /**
   * `POST /invitations/:token/accept`. The invitation must be
   * pending (else `404`) and the session's address must be the invited one,
   * compared case-insensitively (else `403`). The token lookup is a
   * root-pool read — the caller is no Member yet — and the rest is one tenant
   * scope in the invitation's own Workspace, which the route cannot name, so
   * this opens it (`TenantScopes`, at the `mutation` timeout): it spends the
   * invitation under this very token, adds the Member with their
   * `member.joined` and makes the Workspace the User's `last_workspace_id`;
   * a resend, revoke or expiry that lands first leaves nothing written and
   * is `404`.
   */
  async acceptInvitation(
    token: string,
    userId: string
  ): Promise<AcceptedInvitation> {
    const found = await this.findByToken(token)
    const { invitation } = found
    const now = new Date()
    const state = invitationState(invitation, now)
    if (state !== "pending") throw Problems.notFound(NOT_PENDING[state])

    const workspaceId = invitation.workspaceId
    const role = await this.scopes.run(
      { workspaceId, statementTimeoutMs: apiConfig.statementTimeouts.mutation },
      () => this.join(invitation, userId, now)
    )
    if (!role) throw Problems.notFound(NOT_PENDING_ANY_MORE)

    this.logger.log(
      {
        workspace_id: workspaceId,
        user_id: userId,
        invitation_id: invitation.id,
      },
      "Invitation accepted"
    )
    return {
      workspaceId,
      workspaceName: found.workspaceName,
      workspaceSlug: found.workspaceSlug,
      role,
    }
  }

  /**
   * Accept's writes, in the invitation's Workspace scope: the role the User
   * holds after, or null when the invitation moved first.
   */
  private async join(
    invitation: InvitationRow,
    userId: string,
    now: Date
  ): Promise<MemberRole | null> {
    const workspaceId = invitation.workspaceId
    const user = await this.repository.findLiveUser(userId)
    if (!user) throw Problems.unauthenticated("Sign in to continue.")
    if (!isSameAddress(user.email, invitation.email)) {
      throw Problems.forbidden(
        `This invitation was sent to ${maskEmail(invitation.email)}. Sign in with that address to accept it.`
      )
    }
    // An account deleted since the read above joins nothing (scope 01).
    if (!(await this.repository.holdLiveUser(userId))) {
      throw Problems.unauthenticated("Sign in to continue.")
    }
    const spent = await this.repository.consumeInvitation({
      id: invitation.id,
      tokenHash: invitation.tokenHash,
      userId,
      now,
    })
    if (!spent) return null
    const held = await this.repository.joinMember(
      workspaceId,
      userId,
      spent.role
    )
    // Someone already inside keeps their role and does not join twice.
    if (held.joined) {
      await this.audit.record(tenantDb(), {
        workspaceId,
        event: "member.joined",
        actorType: "user",
        actorId: userId,
        payload: {
          user_id: userId,
          role: held.role,
          invitation_id: spent.id,
        },
      })
    }
    await this.preferences.rememberWorkspace(userId, workspaceId, tenantDb())
    return held.role
  }

  async setMemberRole(
    workspaceId: string,
    userId: string,
    targetUserId: string,
    role: MemberRole
  ): Promise<Member> {
    const actorRole = await this.requirePermission(
      workspaceId,
      userId,
      "member:set_role"
    )
    if (!canAssignRole(actorRole, role)) {
      throw new ForbiddenException(
        `A ${actorRole} cannot set the role ${role}.`
      )
    }

    const target = await this.repository.lockMembership(
      workspaceId,
      targetUserId
    )
    if (!target)
      throw new NotFoundException("That member is not in this workspace.")
    if (target.role === "owner") {
      throw new ConflictException(
        "The owner's role changes only through an ownership transfer."
      )
    }
    if (!atLeast(actorRole, target.role)) {
      throw new ForbiddenException(
        "You cannot change a higher role than your own."
      )
    }
    // Setting the role a Member already holds changes nothing to record.
    if (target.role !== role) {
      await this.repository.setMemberRole(workspaceId, targetUserId, role)
      await this.audit.record(tenantDb(), {
        workspaceId,
        event: "member.role_changed",
        actorType: "user",
        actorId: userId,
        payload: {
          user_id: targetUserId,
          from_role: target.role,
          to_role: role,
        },
      })
    }
    return this.requireMember(workspaceId, targetUserId)
  }

  /**
   * `POST /workspaces/:workspaceId/transfer` (scope 02): the `owner` hands
   * the Workspace to another Member, who becomes its `owner` and
   * `workspaces.owner_id`, while the caller becomes an `admin` — the
   * request's one transaction, with one `member.role_changed` per side, so
   * there is never a moment with two owners or none. A `targetUserId` that is not a Member
   * is `404`; the caller themself is `409`.
   *
   * The locks are taken in the order every other write takes them: the new
   * owner's `users` row first (`holdLiveUser`, as an account deletion locks
   * it before its Member rows, and as the `owner_id` foreign key would), then
   * the Workspace row (`lockOwner`, which a deletion of the Workspace takes
   * before cascading into `members`), then the two Member rows in id order.
   * The caller's role is read again under its lock, so of two transfers
   * racing from one owner the second finds an `admin` and is refused.
   */
  async transferOwnership(
    workspaceId: string,
    userId: string,
    targetUserId: string
  ): Promise<Workspace> {
    await this.requirePermission(workspaceId, userId, "workspace:transfer")
    if (targetUserId === userId) {
      throw Problems.conflict(
        "You already own this workspace. Choose another member."
      )
    }

    // An account being deleted is no Member to hand anything to.
    if (!(await this.repository.holdLiveUser(targetUserId))) {
      throw Problems.notFound(NOT_A_MEMBER)
    }
    const ownerId = await this.repository.lockOwner(workspaceId)
    if (ownerId === null) throw Problems.notFound("Workspace not found.")

    const held = new Map<string, MemberRow | null>()
    for (const id of [userId, targetUserId].sort()) {
      held.set(id, await this.repository.lockMembership(workspaceId, id))
    }
    const caller = held.get(userId)
    const target = held.get(targetUserId)
    if (!caller) throw Problems.notFound("Workspace not found.")
    if (caller.role !== "owner" || ownerId !== userId) {
      throw Problems.forbidden(
        "Only the workspace's owner can transfer it, and you no longer own it."
      )
    }
    if (!target) throw Problems.notFound(NOT_A_MEMBER)

    await this.repository.setMemberRole(workspaceId, targetUserId, "owner")
    const row = await this.repository.setOwner(workspaceId, targetUserId)
    await this.repository.setMemberRole(
      workspaceId,
      userId,
      TRANSFERRED_OWNER_ROLE
    )
    // Ids and roles, never an address (ADR-009): the new owner first, then
    // the one who handed it over, both by the caller.
    for (const change of [
      { user_id: targetUserId, from_role: target.role, to_role: "owner" },
      {
        user_id: userId,
        from_role: "owner",
        to_role: TRANSFERRED_OWNER_ROLE,
      },
    ]) {
      await this.audit.record(tenantDb(), {
        workspaceId,
        event: "member.role_changed",
        actorType: "user",
        actorId: userId,
        payload: change,
      })
    }

    this.logger.log(
      {
        workspace_id: workspaceId,
        from_user_id: userId,
        to_user_id: targetUserId,
      },
      "Transferred workspace ownership"
    )
    return toWorkspace(row)
  }

  /**
   * `DELETE …/members/:userId` (scope 02). Removing someone else needs
   * `member:remove` (`admin` and above) and never reaches a role above the
   * caller's own (`403`); removing oneself is leaving, which any Member may
   * do — the route's floor is `viewer` — except the `owner`, who transfers
   * first (`409`), since a Workspace always has its owner. Either way the
   * row goes with its `member.removed`, written by the caller, in the
   * request's one transaction, and the removed Member's next request to the
   * Workspace is `404`.
   */
  async removeMember(
    workspaceId: string,
    userId: string,
    targetUserId: string
  ): Promise<void> {
    const leaving = targetUserId === userId
    const actorRole = await this.requirePermission(
      workspaceId,
      userId,
      leaving ? "workspace:read" : "member:remove"
    )
    const target = await this.repository.lockMembership(
      workspaceId,
      targetUserId
    )
    if (!target) return
    if (target.role === "owner") {
      throw Problems.conflict(
        leaving
          ? "You own this workspace. Transfer it to another member before you leave."
          : "Transfer ownership before removing the owner."
      )
    }
    if (!leaving && !atLeast(actorRole, target.role)) {
      throw new ForbiddenException(
        "You cannot remove a higher role than your own."
      )
    }
    await this.repository.removeMember(workspaceId, targetUserId)
    await this.audit.record(tenantDb(), {
      workspaceId,
      event: "member.removed",
      actorType: "user",
      actorId: userId,
      payload: { user_id: targetUserId, role: target.role },
    })
  }

  /**
   * The Workspaces `userId` owns, oldest first: an account that owns one
   * cannot be deleted until it is transferred or deleted (scope 01). Read on
   * `tx`, the deletion's own root-pool transaction, whose writes it decides.
   */
  async ownedWorkspaces(
    userId: string,
    tx: Db
  ): Promise<{ id: string; name: string }[]> {
    return this.repository.listOwnedBy(userId, tx)
  }

  /**
   * Account deletion's Workspace half (scope 01): every Member row of
   * `userId` removed, each with its `member.removed` entry written by the
   * User themself, on `tx` — the one transaction `AuthService.deleteAccount`
   * opens, so the account and all of its memberships go together or not at
   * all. Each Workspace's writes run in a scope entered on that transaction
   * (`TenantScopes.within`), `app.workspace_id` pointed at it first. An
   * `owner` row is refused: ownership moves by transfer, and the caller has
   * already refused an account that owns a Workspace, so meeting one means
   * a transfer landed in between.
   */
  async leaveEveryWorkspace(userId: string, tx: TenantDb): Promise<number> {
    const memberships = await this.repository.lockMembershipsOf(userId, tx)
    for (const membership of memberships) {
      if (membership.role === "owner") {
        throw Problems.conflict(
          "You own a workspace. Transfer it or delete it before you delete your account."
        )
      }
      await this.scopes.within(tx, membership.workspaceId, async () => {
        await this.repository.removeMember(membership.workspaceId, userId)
        await this.audit.record(tenantDb(), {
          workspaceId: membership.workspaceId,
          event: "member.removed",
          actorType: "user",
          actorId: userId,
          payload: { user_id: userId, role: membership.role },
        })
      })
    }
    return memberships.length
  }

  /**
   * The invitation behind a token, or `404` for one never issued or one a
   * resend replaced — the same answer, so a probe learns nothing.
   */
  private async findByToken(token: string): Promise<InvitationLookup> {
    const found = isInvitationToken(token)
      ? await this.repository.findInvitationByTokenHash(hashSecret(token))
      : null
    if (!found) throw Problems.notFound(NO_SUCH_LINK)
    return found
  }

  /**
   * Room for one more open invitation, inside the request's transaction,
   * which then writes it: a seat under the plan's `seats` (Members plus open
   * invitations; `403 plan_limit_reached`), then `maxOpenInvitations`
   * (architecture 07; `409`). Renewing an invitation that is still pending
   * takes neither — its seat is already counted — while renewing an expired
   * one takes both again.
   *
   * Which of the two a renewal is gets decided under the Workspace row's
   * hold: the row `renewingId` names is read again there, locked, and the
   * clock read after both, so the decision rests on the row the write
   * changes, never on what the caller read before the transaction. An
   * invitation that expired since that read takes its seat again like any
   * other, and a second resend waiting behind a first sees the row the first
   * renewed. A row accepted or revoked since is `409`.
   */
  private async assertInvitationRoom(
    workspaceId: string,
    renewingId: string | null
  ): Promise<void> {
    const plan = await this.holdPlan(workspaceId)
    const renewing = renewingId
      ? await this.repository.lockInvitation(workspaceId, renewingId)
      : null
    if (
      renewingId &&
      (!renewing || renewing.acceptedAt || renewing.revokedAt)
    ) {
      throw Problems.conflict(INVITATION_MOVED)
    }
    const now = new Date()
    const counted =
      renewing && invitationState(renewing, now) === "pending" ? 1 : 0
    if (!counted) {
      await this.refuseUnlessRoom(plan, "seats", () =>
        this.repository.countSeats(workspaceId, now)
      )
    }
    const pending = await this.repository.countPendingInvitations(
      workspaceId,
      now
    )
    if (pending - counted >= workspacesConfig.maxOpenInvitations) {
      throw Problems.conflict(
        `This workspace already has ${workspacesConfig.maxOpenInvitations} open invitations. Revoke one before sending another.`
      )
    }
  }

  /**
   * Refuses a caller whose own email address is unconfirmed with `403
   * email_unverified`: an invitation mails a stranger in the Workspace's
   * name, so only a confirmed address may send one, and confirming it is
   * what lifts the refusal. Read in the request's transaction after the role
   * checks, so the answer is this one only where confirming would help.
   */
  private async requireConfirmedInviter(userId: string): Promise<void> {
    const inviter = await this.repository.findLiveUser(userId)
    if (!inviter) throw Problems.unauthenticated("Sign in to continue.")
    if (!inviter.emailVerifiedAt) {
      throw Problems.emailUnverified(
        "Confirm your email address before inviting people."
      )
    }
  }

  private async insertInvitation(
    values: NewInvitationRow
  ): Promise<InvitationRow> {
    try {
      return await this.repository.insertInvitation(values)
    } catch (error) {
      // Two invites to one address raced, and the partial unique index kept
      // the other one.
      const raced =
        isUniqueViolation(error) &&
        pgErrorOf(error)?.constraint ===
          "invitations_workspace_id_email_pending_key"
      if (raced) throw Problems.conflict(INVITATION_MOVED)
      throw error
    }
  }

  /**
   * Queues the `workspace-invitation` mail with its accept link once the
   * request's transaction commits (`MailService.send`, through
   * `afterTenantCommit`). The key names this link rather than the row: a
   * resend keeps the row and moves `updated_at`, and a key per row would be
   * swallowed by the queue while the earlier job is retained.
   */
  private async sendInvitation(
    row: InvitationRow,
    token: string
  ): Promise<void> {
    const workspace = await this.repository.findById(row.workspaceId)
    const inviter = row.invitedBy
      ? await this.repository.findLiveUser(row.invitedBy)
      : null
    this.mail.send({
      to: row.email,
      template: workspacesConfig.invitationTemplate,
      props: {
        // The mail then reads "… invited you to join their workspace on
        // Acme", with no article for `pnpm init:project`'s rename to break.
        workspaceName: workspace?.name ?? "their workspace",
        inviterName: inviter?.name ?? "A teammate",
        role: row.role,
        acceptUrl: invitationUrl(this.appUrl, token),
        expiresAt: row.expiresAt.toISOString(),
        // The length the mail says beside the day: every link is issued
        // for this long (`invitationExpiry`), a resend's included.
        expiresInDays: workspacesConfig.invitationTtlDays,
      },
      key: `${workspacesConfig.invitationTemplate}/${row.id}/${row.updatedAt.getTime()}`,
    })
  }

  private async requireMember(
    workspaceId: string,
    userId: string
  ): Promise<Member> {
    const found = await this.repository.findMemberWithUser(workspaceId, userId)
    if (!found)
      throw new NotFoundException("That member is not in this workspace.")
    return toMember(found)
  }

  /**
   * The slug to store for `candidate`. A slug someone typed that is in
   * `RESERVED_SLUGS` is `409` (scope 02); one derived from a name is never
   * refused for it — a Workspace called "Pricing" is `pricing-2` — because
   * the caller chose a name, not a slug.
   */
  private async resolveSlug(
    candidate: string,
    lost: ReadonlySet<string> = new Set(),
    derived = false
  ): Promise<string> {
    const base = slugify(candidate)
    if (base.length === 0) {
      throw new UnprocessableEntityException(
        "That name does not produce a usable URL. Pick a slug."
      )
    }
    const reserved = isReservedWorkspaceSlug(base)
    if (reserved && !derived) {
      throw new ConflictException(`"${base}" is reserved.`)
    }
    const taken = await this.repository.takenSlugs(
      base.slice(0, SLUG_MAX_LENGTH - SLUG_TAIL_ROOM)
    )
    // After a lost race the next number is exactly what the other racers
    // pick too, so a retry goes straight to a random tail. A reserved base
    // counts as taken, so a derived one moves on to its first suffix.
    const slug = uniqueSlug(
      base,
      new Set([...taken, ...lost, ...(reserved ? [base] : [])]),
      lost.size > 0 ? 1 : undefined
    )
    if (!isValidSlug(slug)) {
      throw new UnprocessableEntityException("That slug is not usable.")
    }
    return slug
  }
}
