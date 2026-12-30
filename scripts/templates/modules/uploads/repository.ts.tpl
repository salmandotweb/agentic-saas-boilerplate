import { Injectable } from "@nestjs/common"
import { and, eq, getTableColumns, gt, isNotNull, isNull, or, sql } from "drizzle-orm"

import { tenantDb } from "../../common/tenant/tenant.storage.js"
import type { TenantDb } from "../../database/database.types.js"
import {
  type Keyed,
  type Keyset,
  keysetAfter,
  keysetOrder,
  keysetTimestamp,
} from "../../database/keyset.js"
import {
  type NewUploadRow,
  type UploadRow,
  uploads,
} from "../../database/schema/index.js"

/**
 * Every query the uploads module makes, in the tenant scope's transaction
 * (`tenantDb()`, architecture 03 § Repositories). Each is scoped by
 * `workspace_id` as well as by id: row-level security is the floor, the
 * explicit predicate is the index, and a stale id reads as `404`, never as
 * another Workspace's row.
 */
@Injectable()
export class UploadsRepository {
  private get db(): TenantDb {
    return tenantDb()
  }

  /** Newest first, the id last: one keyset page. */
  async listForWorkspace(
    workspaceId: string,
    page: Keyset
  ): Promise<Keyed<UploadRow>[]> {
    const order = [uploads.createdAt, uploads.id]
    return this.db
      .select({
        ...getTableColumns(uploads),
        cursorAt: keysetTimestamp(uploads.createdAt),
      })
      .from(uploads)
      .where(
        and(
          eq(uploads.workspaceId, workspaceId),
          keysetAfter(order, page.after, "desc")
        )
      )
      .orderBy(...keysetOrder(order, "desc"))
      .limit(page.take)
  }

  async findInWorkspace(
    workspaceId: string,
    uploadId: string
  ): Promise<UploadRow | null> {
    const [row] = await this.db
      .select()
      .from(uploads)
      .where(and(eq(uploads.id, uploadId), eq(uploads.workspaceId, workspaceId)))
      .limit(1)
    return row ?? null
  }

  /**
   * The bytes the Workspace's plan is measured against: every confirmed
   * file, and every upload started since `pendingSince` — one that may
   * still arrive holds its place, so two uploads cannot both be let in to
   * the last megabyte. One started before it has lapsed and holds nothing.
   */
  async storedBytes(workspaceId: string, pendingSince: Date): Promise<number> {
    const [row] = await this.db
      .select({
        bytes: sql<string>`coalesce(sum(${uploads.sizeBytes}), 0)`,
      })
      .from(uploads)
      .where(
        and(
          eq(uploads.workspaceId, workspaceId),
          or(
            isNotNull(uploads.confirmedAt),
            gt(uploads.createdAt, pendingSince)
          )
        )
      )
    return Number(row?.bytes ?? 0)
  }

  async insert(values: NewUploadRow): Promise<UploadRow> {
    const [row] = await this.db.insert(uploads).values(values).returning()
    if (!row) throw new Error("Insert into uploads returned no row")
    return row
  }

  /**
   * Marks a waiting upload confirmed and returns it — null when it was
   * confirmed already or is gone, so two confirms cannot both record it.
   */
  async confirm(
    workspaceId: string,
    uploadId: string,
    at: Date
  ): Promise<UploadRow | null> {
    const [row] = await this.db
      .update(uploads)
      .set({ confirmedAt: at, updatedAt: at })
      .where(
        and(
          eq(uploads.id, uploadId),
          eq(uploads.workspaceId, workspaceId),
          isNull(uploads.confirmedAt)
        )
      )
      .returning()
    return row ?? null
  }

  /** Deletes the row and returns it — null for an id that was not there. */
  async delete(
    workspaceId: string,
    uploadId: string
  ): Promise<UploadRow | null> {
    const [row] = await this.db
      .delete(uploads)
      .where(and(eq(uploads.id, uploadId), eq(uploads.workspaceId, workspaceId)))
      .returning()
    return row ?? null
  }
}
