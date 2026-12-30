import { Injectable, NotFoundException } from "@nestjs/common"

import { apiConfig } from "../../common/api.config.js"
import { auditActorOf } from "../../common/auth/actor.js"
import {
  CursorCodec,
  type Paged,
  type PageRequest,
} from "../../common/http/cursor.js"
import { Problems } from "../../common/problems/problem.exception.js"
import { TenantScopes } from "../../common/tenant/tenant-scopes.js"
import {
  afterTenantCommit,
  tenantDb,
} from "../../common/tenant/tenant.storage.js"
import type { WorkspaceContext } from "../../common/tenant/workspace-context.js"
import type { UploadRow } from "../../database/schema/index.js"
import { AuditService } from "../audit/audit.service.js"
import { planOf } from "../workspaces/core/plan-limits.js"
import type { Permission } from "../workspaces/core/roles.js"
import { WorkspacesService } from "../workspaces/workspaces.service.js"
import { objectKey } from "./core/object-key.js"
import { storageRefusal } from "./core/storage-quota.js"
import { toUploadDto, type UploadDto } from "./dto/upload.dto.js"
import {
  type SignedLink,
  StorageClient,
  StorageError,
  storageNotSetUp,
} from "./storage.client.js"
import { uploadsConfig } from "./uploads.config.js"
import { UploadsRepository } from "./uploads.repository.js"

export interface Upload {
  id: string
  workspaceId: string
  name: string
  contentType: string
  sizeBytes: number
  /** Null until the file has been seen in storage. */
  confirmedAt: Date | null
  /** Null once the creating account is gone. */
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
}

export interface StartUploadInput {
  name: string
  contentType: string
  sizeBytes: number
}

/** A started upload: its record, and where the browser sends the bytes. */
export interface StartedUpload {
  upload: Upload
  target: SignedLink & { headers: Record<string, string> }
}

export function toUpload(row: UploadRow): Upload {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    contentType: row.contentType,
    sizeBytes: row.sizeBytes,
    confirmedAt: row.confirmedAt,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/**
 * Uploads: the files a Workspace owns (`docs/modules/uploads.md`). The
 * bytes never pass through the API — a browser sends a file straight to the
 * bucket on a link signed here, and fetches it back on another:
 *
 * 1. `start` records the upload, holds it to the plan's storage, and signs
 *    a `PUT` for exactly its size and type;
 * 2. the browser sends the file to storage;
 * 3. `confirm` looks at the object in storage and, when it is there and the
 *    size it was started for, marks the upload confirmed and records
 *    `upload.created`.
 *
 * Each method takes the request's `WorkspaceContext`, so a query cannot
 * scope itself to anything but the caller's Workspace, and re-checks the
 * specific permission (`authorize`): a `viewer` reads and downloads
 * (`upload:read`), a `member` uploads and deletes (`upload:write`).
 *
 * A call to storage is never made inside the tenant scope, whose pooled
 * connection it would hold (architecture 02; `OutboundHttp` refuses).
 * `confirm` therefore does its checks in the request's transaction, asks
 * storage once it has committed, and then writes — the row and its audit
 * event together, the role read again — in a second, short scope
 * (`TenantScopes.run`); its route carries `@RequireAfterCommit()`, so a
 * failure there is the request's. `remove` writes first: the row and
 * `upload.deleted` go in the request's transaction and the object after it
 * commits, so nothing is destroyed that is not recorded (ADR-009).
 */
@Injectable()
export class UploadsService {
  constructor(
    private readonly repository: UploadsRepository,
    private readonly storage: StorageClient,
    private readonly workspaces: WorkspacesService,
    private readonly audit: AuditService,
    private readonly cursors: CursorCodec,
    private readonly scopes: TenantScopes
  ) {}

  /** Newest first; one keyset page. Waiting uploads are listed too. */
  async list(
    scope: WorkspaceContext,
    page: PageRequest
  ): Promise<Paged<Upload>> {
    await this.authorize(scope, "upload:read")
    const { rows, nextCursor } = await this.cursors.read(
      ["uploads", scope.workspaceId],
      page,
      (keyset) => this.repository.listForWorkspace(scope.workspaceId, keyset),
      (row) => [row.cursorAt, row.id]
    )
    return { items: rows.map(toUpload), nextCursor }
  }

  async get(scope: WorkspaceContext, uploadId: string): Promise<Upload> {
    await this.authorize(scope, "upload:read")
    return toUpload(await this.require(scope.workspaceId, uploadId))
  }

  /**
   * Records an upload about to be sent and signs where it goes. `409
   * provider_unavailable` with no bucket configured; `403
   * plan_limit_reached` when the file would take the Workspace past its
   * plan's storage — measured with the Workspace's row held, so two uploads
   * cannot both be let in to the last megabyte, and counting uploads still
   * on their way.
   */
  async start(
    scope: WorkspaceContext,
    input: StartUploadInput
  ): Promise<StartedUpload> {
    await this.authorize(scope, "upload:write")
    if (!this.storage.configured()) throw storageNotSetUp()
    const now = new Date()
    // `assertWithinPlan` holds the Workspace's row, then asks for the count
    // only on a plan with a limit. The limit is in megabytes and the
    // decision is in bytes, so the count is where it is made: the refusal
    // is thrown here, with the figures it was decided on.
    await this.workspaces.assertWithinPlan(
      scope.workspaceId,
      "storageMb",
      async () => {
        const used = await this.repository.storedBytes(
          scope.workspaceId,
          new Date(now.getTime() - uploadsConfig.pendingTtlMs)
        )
        const { plan } = await this.workspaces.get(scope.workspaceId)
        const refusal = storageRefusal(planOf(plan), used, input.sizeBytes)
        if (refusal) {
          throw Problems.planLimit(
            { key: "storageMb", value: refusal.value },
            refusal.current,
            refusal.upgradePath,
            refusal.detail
          )
        }
        return 0
      }
    )
    const row = await this.repository.insert({
      workspaceId: scope.workspaceId,
      name: input.name.trim(),
      contentType: input.contentType,
      sizeBytes: input.sizeBytes,
      createdBy: scope.actor.kind === "user" ? scope.actor.userId : null,
    })
    return {
      upload: toUpload(row),
      target: this.storage.putTarget(
        objectKey(row.workspaceId, row.id),
        { contentType: row.contentType, sizeBytes: row.sizeBytes },
        now
      ),
    }
  }

  /**
   * Confirms an upload whose file has arrived. The answer is the upload as
   * it stands once storage has been asked: `409 conflict` when the file is
   * not there, is not the size the upload was started for, or the upload
   * lapsed; `503` when storage does not answer. Confirming a confirmed
   * upload answers it again and records nothing.
   *
   * The returned object is filled in after the request's transaction
   * commits and before the response is written (`@RequireAfterCommit()`).
   */
  async confirm(scope: WorkspaceContext, uploadId: string): Promise<UploadDto> {
    await this.authorize(scope, "upload:write")
    if (!this.storage.configured()) throw storageNotSetUp()
    const row = await this.require(scope.workspaceId, uploadId)
    const answer = toUploadDto(toUpload(row))
    if (row.confirmedAt) return answer
    if (
      Date.now() - row.createdAt.getTime() >
      uploadsConfig.pendingTtlMs
    ) {
      throw Problems.conflict(
        "This upload expired before it was confirmed. Start it again."
      )
    }
    afterTenantCommit(async () => {
      const size = await this.inStorage(() =>
        this.storage.sizeOf(objectKey(row.workspaceId, row.id))
      )
      if (size === null) {
        throw Problems.conflict(
          "The file hasn't arrived in storage yet. Send it, then confirm again."
        )
      }
      if (size !== row.sizeBytes) {
        throw Problems.conflict(
          "The file in storage isn't the size this upload was started for. Start it again."
        )
      }
      const confirmed = await this.inNewScope(scope, async () => {
        // Storage may have taken seconds: the role is read again, as the
        // database has it in the transaction that writes.
        await this.authorize(scope, "upload:write")
        const marked = await this.repository.confirm(
          row.workspaceId,
          row.id,
          new Date()
        )
        if (!marked) {
          // Confirmed by another request meanwhile, or deleted.
          return this.repository.findInWorkspace(row.workspaceId, row.id)
        }
        await this.record(scope, "upload.created", marked)
        return marked
      })
      if (!confirmed) throw new NotFoundException("Upload not found.")
      Object.assign(answer, toUploadDto(toUpload(confirmed)))
    })
    return answer
  }

  /**
   * A link the file can be fetched from for a few minutes. `409 conflict`
   * for an upload that was never confirmed: there may be nothing there.
   */
  async download(
    scope: WorkspaceContext,
    uploadId: string
  ): Promise<SignedLink> {
    await this.authorize(scope, "upload:read")
    if (!this.storage.configured()) throw storageNotSetUp()
    const row = await this.require(scope.workspaceId, uploadId)
    if (!row.confirmedAt) {
      throw Problems.conflict("This file hasn't finished uploading.")
    }
    return this.storage.getLink(objectKey(row.workspaceId, row.id), {
      name: row.name,
      contentType: row.contentType,
    })
  }

  /**
   * Deletes an upload: its row and the `upload.deleted` event in the
   * request's own transaction (ADR-009), and its object once that has
   * committed. The file is never destroyed before the delete is recorded;
   * a removal storage refuses leaves an object no row names, which no link
   * is ever signed for, and the failure is logged. `upload.deleted` is
   * recorded for a file that was confirmed; one that never arrived was
   * never the Workspace's. With no bucket configured only the row goes.
   */
  async remove(scope: WorkspaceContext, uploadId: string): Promise<void> {
    await this.authorize(scope, "upload:write")
    const deleted = await this.repository.delete(scope.workspaceId, uploadId)
    if (!deleted) return
    // `audit_events` has no key to this table, so the event outlives the row.
    if (deleted.confirmedAt) {
      await this.record(scope, "upload.deleted", deleted)
    }
    if (!this.storage.configured()) return
    afterTenantCommit(() =>
      this.storage.remove(objectKey(deleted.workspaceId, deleted.id))
    )
  }

  /**
   * The row, or `404`: for a module whose rows hang off this one, to prove
   * it is inside the caller's Workspace before doing anything else.
   */
  async require(workspaceId: string, uploadId: string): Promise<UploadRow> {
    const row = await this.repository.findInWorkspace(workspaceId, uploadId)
    if (!row) throw new NotFoundException("Upload not found.")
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

  /** A call to storage; its failure is `503`, never the storage's own words. */
  private async inStorage<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call()
    } catch (error) {
      if (!(error instanceof StorageError)) throw error
      throw Problems.upstreamUnavailable(
        "File storage did not answer. Try again in a minute.",
        error
      )
    }
  }

  /**
   * A second, short scope for the write that follows a call to storage, in
   * the caller's Workspace: the request's own has committed by then.
   */
  private inNewScope<T>(
    scope: WorkspaceContext,
    work: () => Promise<T>
  ): Promise<T> {
    return this.scopes.run(
      {
        workspaceId: scope.workspaceId,
        statementTimeoutMs: apiConfig.statementTimeouts.mutation,
        context: scope,
      },
      work
    )
  }

  /** An `upload.*` event, in the transaction of the change. */
  private async record(
    scope: WorkspaceContext,
    event: "upload.created" | "upload.deleted",
    row: UploadRow
  ): Promise<void> {
    await this.audit.record(tenantDb(), {
      workspaceId: row.workspaceId,
      event,
      ...auditActorOf(scope.actor),
      payload: { upload_id: row.id },
    })
  }
}
