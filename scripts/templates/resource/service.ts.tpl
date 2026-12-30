import { Injectable, NotFoundException } from "@nestjs/common"

import { auditActorOf } from "../../common/auth/actor.js"
import {
  CursorCodec,
  type Paged,
  type PageRequest,
} from "../../common/http/cursor.js"
import { Problems } from "../../common/problems/problem.exception.js"
import { tenantDb } from "../../common/tenant/tenant.storage.js"
import type { WorkspaceContext } from "../../common/tenant/workspace-context.js"
import type { __Pascal__Row } from "../../database/schema/index.js"
import { AuditService } from "../audit/audit.service.js"
import type { Permission } from "../workspaces/core/roles.js"
import { WorkspacesService } from "../workspaces/workspaces.service.js"
import { __Pascals__Repository } from "./__kebabs__.repository.js"

export interface __Pascal__ {
  id: string
  workspaceId: string
  name: string
  /** Null once the creating account is gone. */
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
}

export interface Create__Pascal__Input {
  name: string
}

/** JSON merge-patch: an absent key keeps its value. */
export interface __Pascal__PatchInput {
  name?: string | undefined
}

export function to__Pascal__(row: __Pascal__Row): __Pascal__ {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/**
 * __Humans__. Each method takes the request's `WorkspaceContext`, so a query
 * cannot scope itself to anything but the caller's Workspace, and:
 *
 * - re-checks the specific permission (`authorize`): a `viewer` reads
 *   (`__snake__:read`), a `member` creates, edits and deletes
 *   (`__snake__:write`), as architecture 02 has it;
 * - records creating and deleting in the audit log, in the request's
 *   transaction (ADR-009), with ids only in the payload.
 */
@Injectable()
export class __Pascals__Service {
  constructor(
    private readonly repository: __Pascals__Repository,
    private readonly workspaces: WorkspacesService,
    private readonly audit: AuditService,
    private readonly cursors: CursorCodec
  ) {}

  /** Newest first; one keyset page. */
  async list(
    scope: WorkspaceContext,
    page: PageRequest
  ): Promise<Paged<__Pascal__>> {
    await this.authorize(scope, "__snake__:read")
    const { rows, nextCursor } = await this.cursors.read(
      ["__snakes__", scope.workspaceId],
      page,
      (keyset) => this.repository.listForWorkspace(scope.workspaceId, keyset),
      (row) => [row.cursorAt, row.id]
    )
    return { items: rows.map(to__Pascal__), nextCursor }
  }

  async get(scope: WorkspaceContext, __camel__Id: string): Promise<__Pascal__> {
    await this.authorize(scope, "__snake__:read")
    return to__Pascal__(await this.require(scope.workspaceId, __camel__Id))
  }

  async create(
    scope: WorkspaceContext,
    input: Create__Pascal__Input
  ): Promise<__Pascal__> {
    await this.authorize(scope, "__snake__:write")
    const row = await this.repository.insert({
      workspaceId: scope.workspaceId,
      name: input.name.trim(),
      createdBy: scope.actor.kind === "user" ? scope.actor.userId : null,
    })
    await this.record(scope, "__snake__.created", row)
    return to__Pascal__(row)
  }

  async update(
    scope: WorkspaceContext,
    __camel__Id: string,
    patch: __Pascal__PatchInput
  ): Promise<__Pascal__> {
    await this.authorize(scope, "__snake__:write")
    const next: Parameters<__Pascals__Repository["update"]>[2] = {}
    if (patch.name !== undefined) next.name = patch.name.trim()
    const updated = await this.repository.update(
      scope.workspaceId,
      __camel__Id,
      next
    )
    if (!updated) throw new NotFoundException("__Human__ not found.")
    return to__Pascal__(updated)
  }

  async remove(scope: WorkspaceContext, __camel__Id: string): Promise<void> {
    await this.authorize(scope, "__snake__:write")
    const deleted = await this.repository.delete(scope.workspaceId, __camel__Id)
    // `audit_events` has no key to this table, so the event outlives the row.
    if (deleted) await this.record(scope, "__snake__.deleted", deleted)
  }

  /**
   * The row, or `404`: for a module whose rows hang off this one, to prove
   * it is inside the caller's Workspace before doing anything else.
   */
  async require(
    workspaceId: string,
    __camel__Id: string
  ): Promise<__Pascal__Row> {
    const row = await this.repository.findInWorkspace(workspaceId, __camel__Id)
    if (!row) throw new NotFoundException("__Human__ not found.")
    return row
  }

  /**
   * `permission`, checked against the caller's role as the database has it
   * now, inside the transaction. These routes take a browser session only,
   * so a service token is refused here as well as at the guard.
   */
  private async authorize(
    scope: WorkspaceContext,
    permission: Permission
  ): Promise<void> {
    if (scope.actor.kind === "service_token") {
      throw Problems.forbidden("A service token cannot do this.")
    }
    await this.workspaces.requirePermission(
      scope.workspaceId,
      scope.actor.userId,
      permission
    )
  }

  /** A `__snake__.*` event, in the transaction of the change. */
  private async record(
    scope: WorkspaceContext,
    event: "__snake__.created" | "__snake__.deleted",
    row: __Pascal__Row
  ): Promise<void> {
    await this.audit.record(tenantDb(), {
      workspaceId: row.workspaceId,
      event,
      ...auditActorOf(scope.actor),
      payload: { __snake___id: row.id },
    })
  }
}
