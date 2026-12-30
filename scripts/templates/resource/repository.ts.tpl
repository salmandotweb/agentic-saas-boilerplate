import { Injectable } from "@nestjs/common"
import { and, eq, getTableColumns } from "drizzle-orm"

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
  __camels__,
  type __Pascal__Row,
  type New__Pascal__Row,
} from "../../database/schema/index.js"

/**
 * Every query the __humans__ module makes, in the tenant scope's transaction
 * (`tenantDb()`, architecture 03 § Repositories). Each is scoped by
 * `workspace_id` as well as by id: row-level security is the floor, the
 * explicit predicate is the index, and a stale id reads as `404`, never as
 * another Workspace's row.
 */
@Injectable()
export class __Pascals__Repository {
  private get db(): TenantDb {
    return tenantDb()
  }

  /** Newest first, the id last: one keyset page. */
  async listForWorkspace(
    workspaceId: string,
    page: Keyset
  ): Promise<Keyed<__Pascal__Row>[]> {
    const order = [__camels__.createdAt, __camels__.id]
    return this.db
      .select({
        ...getTableColumns(__camels__),
        cursorAt: keysetTimestamp(__camels__.createdAt),
      })
      .from(__camels__)
      .where(
        and(
          eq(__camels__.workspaceId, workspaceId),
          keysetAfter(order, page.after, "desc")
        )
      )
      .orderBy(...keysetOrder(order, "desc"))
      .limit(page.take)
  }

  async findInWorkspace(
    workspaceId: string,
    __camel__Id: string
  ): Promise<__Pascal__Row | null> {
    const [row] = await this.db
      .select()
      .from(__camels__)
      .where(
        and(
          eq(__camels__.id, __camel__Id),
          eq(__camels__.workspaceId, workspaceId)
        )
      )
      .limit(1)
    return row ?? null
  }

  async insert(values: New__Pascal__Row): Promise<__Pascal__Row> {
    const [row] = await this.db.insert(__camels__).values(values).returning()
    if (!row) throw new Error("Insert into __snakes__ returned no row")
    return row
  }

  async update(
    workspaceId: string,
    __camel__Id: string,
    patch: Partial<Pick<New__Pascal__Row, "name">>
  ): Promise<__Pascal__Row | null> {
    const [row] = await this.db
      .update(__camels__)
      .set({ ...patch, updatedAt: new Date() })
      .where(
        and(
          eq(__camels__.id, __camel__Id),
          eq(__camels__.workspaceId, workspaceId)
        )
      )
      .returning()
    return row ?? null
  }

  /** Deletes the row and returns it — null for an id that was not there. */
  async delete(
    workspaceId: string,
    __camel__Id: string
  ): Promise<__Pascal__Row | null> {
    const [row] = await this.db
      .delete(__camels__)
      .where(
        and(
          eq(__camels__.id, __camel__Id),
          eq(__camels__.workspaceId, workspaceId)
        )
      )
      .returning()
    return row ?? null
  }
}
