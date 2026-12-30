import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common"

import { auditActorOf } from "../../common/auth/actor.js"
import {
  CursorCodec,
  type PageRequest,
  type Paged,
} from "../../common/http/cursor.js"
import { Problems } from "../../common/problems/problem.exception.js"
import { tenantDb } from "../../common/tenant/tenant.storage.js"
import type { WorkspaceContext } from "../../common/tenant/workspace-context.js"
import type { MemberRole } from "../../database/schema/enums.js"
import type { ProjectRow } from "../../database/schema/index.js"
import { AuditService } from "../audit/audit.service.js"
import { can, type Permission } from "../workspaces/core/roles.js"
import {
  isReservedProjectSlug,
  isValidSlug,
  slugify,
  uniqueSlug,
} from "../workspaces/core/slug.js"
import { WorkspacesService } from "../workspaces/workspaces.service.js"
import { ProjectsRepository } from "./projects.repository.js"

export interface Project {
  id: string
  workspaceId: string
  name: string
  slug: string
  description: string | null
  /** Null once the creating account is gone, and for a service token's. */
  createdBy: string | null
  archivedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export interface CreateProjectInput {
  name: string
  slug?: string | undefined
  description?: string | null | undefined
}

/** JSON merge-patch: absent keeps, `description: null` clears. */
export interface ProjectPatchInput {
  name?: string | undefined
  slug?: string | undefined
  description?: string | null | undefined
  archived?: boolean | undefined
}

/** An archived Project's fields, refused until it is restored (scope 03). */
const ARCHIVED_READ_ONLY =
  "This project is archived, so it is read-only. Restore it to change it."

/** The role a service token acts with: never enough to manage anything. */
const TOKEN_ROLE: MemberRole = "member"

export function toProject(row: ProjectRow): Project {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    slug: row.slug,
    description: row.description,
    createdBy: row.createdBy,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/**
 * Projects (scope 03): the template's example resource, and the pattern to
 * copy for your own. Each method takes the request's `WorkspaceContext`, so
 * a query cannot scope itself to anything but the caller's Workspace, and:
 *
 * - re-checks the specific permission (`authorize`): a `member` creates and
 *   edits (`project:write`); archiving, restoring and deleting are
 *   `project:manage`, `admin` and above (architecture 02). A service token
 *   acts as a `member`, within the scopes its route declared;
 * - counts creating and restoring against the plan's `projects`, the active
 *   Projects (scope 06), with the Workspace row held so two creates racing
 *   for the last one take turns;
 * - records creating, archiving, restoring and deleting in the audit log,
 *   in the request's transaction (ADR-009).
 *
 * An archived Project is read-only until it is restored.
 */
@Injectable()
export class ProjectsService {
  constructor(
    private readonly repository: ProjectsRepository,
    private readonly workspaces: WorkspacesService,
    private readonly audit: AuditService,
    private readonly cursors: CursorCodec
  ) {}

  /** Newest first, archived Projects only on request; one keyset page. */
  async list(
    scope: WorkspaceContext,
    includeArchived: boolean,
    page: PageRequest
  ): Promise<Paged<Project>> {
    await this.authorize(scope, "project:read")
    const { rows, nextCursor } = await this.cursors.read(
      ["projects", scope.workspaceId, includeArchived],
      page,
      (keyset) =>
        this.repository.listForWorkspace(
          scope.workspaceId,
          includeArchived,
          keyset
        ),
      (row) => [row.cursorAt, row.id]
    )
    return { items: rows.map(toProject), nextCursor }
  }

  async get(scope: WorkspaceContext, projectId: string): Promise<Project> {
    await this.authorize(scope, "project:read")
    return toProject(await this.require(scope.workspaceId, projectId))
  }

  async create(
    scope: WorkspaceContext,
    input: CreateProjectInput
  ): Promise<Project> {
    await this.authorize(scope, "project:write")
    const slug = await this.resolveSlug(
      scope.workspaceId,
      input.slug ?? input.name,
      input.slug === undefined
    )
    await this.assertRoomForOneMore(scope.workspaceId)
    const row = await this.repository.insert({
      workspaceId: scope.workspaceId,
      name: input.name.trim(),
      slug,
      description: input.description ?? null,
      createdBy: scope.actor.kind === "user" ? scope.actor.userId : null,
    })
    await this.record(scope, "project.created", row)
    return toProject(row)
  }

  /**
   * A merge-patch of the fields (`project:write`) and of `archived`, which
   * only `project:manage` may send, archiving or restoring (a `member`'s is
   * `403` and changes nothing). Restoring counts against `projects` like a
   * create. An archived Project is read-only: a field changes only in the
   * patch that restores it, and otherwise the whole patch is `409 conflict`.
   */
  async update(
    scope: WorkspaceContext,
    projectId: string,
    patch: ProjectPatchInput
  ): Promise<Project> {
    const role = await this.authorize(scope, "project:write")
    if (patch.archived !== undefined) {
      requireManage(role, patch.archived ? "archive" : "restore")
    }
    const { workspaceId } = scope
    await this.require(workspaceId, projectId)

    const next: Parameters<ProjectsRepository["update"]>[2] = {}
    if (patch.name !== undefined) next.name = patch.name.trim()
    if (patch.slug !== undefined) {
      next.slug = await this.resolveSlug(workspaceId, patch.slug)
    }
    if (patch.description !== undefined) next.description = patch.description

    // Held, so an archive landing between this read and the write below
    // cannot let an edit through to a read-only Project.
    if (Object.keys(next).length > 0 && patch.archived !== false) {
      const held = await this.repository.lockInWorkspace(workspaceId, projectId)
      if (!held) throw new NotFoundException("Project not found.")
      if (held.archivedAt) throw Problems.conflict(ARCHIVED_READ_ONLY)
    }
    const updated = await this.repository.update(workspaceId, projectId, next)
    if (!updated) throw new NotFoundException("Project not found.")
    if (patch.archived === undefined) return toProject(updated)

    // The update above holds the row, so `archived_at` is current: an
    // archived Project coming back is one more active Project.
    if (!patch.archived && updated.archivedAt) {
      await this.assertRoomForOneMore(workspaceId)
    }
    // Archiving an archived Project, or restoring an active one, moves
    // nothing and records nothing.
    const moved = await this.repository.setArchived(
      workspaceId,
      projectId,
      patch.archived
    )
    if (!moved) return toProject(updated)
    await this.record(
      scope,
      patch.archived ? "project.archived" : "project.restored",
      moved
    )
    return toProject(moved)
  }

  /** Hard-deletes a Project; `project:manage`, `admin` and above. */
  async remove(scope: WorkspaceContext, projectId: string): Promise<void> {
    const role = await this.authorize(scope, "project:write")
    requireManage(role, "delete")
    const deleted = await this.repository.delete(scope.workspaceId, projectId)
    // `audit_events` has no Project key, so the event outlives the Project.
    if (deleted) await this.record(scope, "project.deleted", deleted)
  }

  /**
   * The Project, or `404`: for a module whose rows hang off a Project, to
   * prove it is inside the caller's Workspace before doing anything else.
   */
  async require(workspaceId: string, projectId: string): Promise<ProjectRow> {
    const row = await this.repository.findInWorkspace(workspaceId, projectId)
    if (!row) throw new NotFoundException("Project not found.")
    return row
  }

  /**
   * `require`, for a write to what hangs off the Project: an archived
   * Project is read-only, so it is `409 conflict` until it is restored. The
   * row is held for the rest of the transaction, so an archive landing
   * between this read and the write waits for it, and one that landed first
   * is read here.
   */
  async requireWritable(
    workspaceId: string,
    projectId: string
  ): Promise<ProjectRow> {
    const row = await this.repository.holdInWorkspace(workspaceId, projectId)
    if (!row) throw new NotFoundException("Project not found.")
    if (row.archivedAt) throw Problems.conflict(ARCHIVED_READ_ONLY)
    return row
  }

  /**
   * The caller's role, once `permission` is checked against it: a User's is
   * read again inside the transaction, so a role changed since the guard
   * read it counts; a token's is `TOKEN_ROLE`, within the scope its route
   * declared.
   */
  private async authorize(
    scope: WorkspaceContext,
    permission: Permission
  ): Promise<MemberRole> {
    if (scope.actor.kind === "service_token") {
      if (!can(TOKEN_ROLE, permission)) {
        throw Problems.forbidden("A service token cannot do this.")
      }
      return TOKEN_ROLE
    }
    return this.workspaces.requirePermission(
      scope.workspaceId,
      scope.actor.userId,
      permission
    )
  }

  /** `projects` (scope 06): room under the plan for one more active Project. */
  private async assertRoomForOneMore(workspaceId: string): Promise<void> {
    await this.workspaces.assertWithinPlan(workspaceId, "projects", () =>
      this.repository.countActive(workspaceId)
    )
  }

  /** A `project.*` event, in the transaction of the change. */
  private async record(
    scope: WorkspaceContext,
    event:
      | "project.created"
      | "project.archived"
      | "project.restored"
      | "project.deleted",
    project: ProjectRow
  ): Promise<void> {
    await this.audit.record(tenantDb(), {
      workspaceId: project.workspaceId,
      event,
      ...auditActorOf(scope.actor),
      payload: { project_id: project.id, name: project.name },
    })
  }

  /**
   * The slug to store for `candidate`, as `WorkspacesService.resolveSlug`
   * finds one. A slug the caller typed that is in `RESERVED_PROJECT_SLUGS`
   * never gets here — `projectSlugSchema` answers it `422` — and would be
   * `409` if it did; one derived from a name is never refused for it — a
   * Project called "Settings" is `settings-2` — because the caller chose a
   * name, not a slug.
   */
  private async resolveSlug(
    workspaceId: string,
    candidate: string,
    derived = false
  ): Promise<string> {
    const base = slugify(candidate)
    if (base.length === 0) {
      throw new UnprocessableEntityException(
        "That name does not produce a usable URL. Pick a slug."
      )
    }
    const reserved = isReservedProjectSlug(base)
    if (reserved && !derived) {
      throw new ConflictException(`"${base}" is reserved.`)
    }
    const taken = await this.repository.takenSlugs(workspaceId)
    // A reserved base counts as taken, so a derived one moves on to its
    // first suffix.
    const slug = uniqueSlug(base, reserved ? new Set([...taken, base]) : taken)
    if (!isValidSlug(slug)) {
      throw new UnprocessableEntityException("That slug is not usable.")
    }
    return slug
  }
}

/** `project:manage` (architecture 02): archive, restore and delete are `admin`. */
function requireManage(
  role: MemberRole,
  action: "archive" | "restore" | "delete"
): void {
  if (!can(role, "project:manage")) {
    throw Problems.forbidden(
      `Only an admin or the owner can ${action} a project; your role is ${role}.`
    )
  }
}
