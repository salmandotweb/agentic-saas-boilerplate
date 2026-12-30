import { Injectable } from "@nestjs/common"
import { and, eq, getTableColumns, sql } from "drizzle-orm"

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
  type ConversationRow,
  conversations,
  type NewConversationRow,
} from "../../database/schema/index.js"

/**
 * Every query against `conversations`, in the tenant scope's transaction
 * (`tenantDb()`, architecture 03 § Repositories). Each is scoped by
 * `workspace_id` as well as by id: row-level security is the floor, the
 * explicit predicate is the index, and a stale id reads as `404`, never as
 * another Workspace's row.
 */
@Injectable()
export class ConversationsRepository {
  private get db(): TenantDb {
    return tenantDb()
  }

  /** The most recently active first, the id last: one keyset page. */
  async listForWorkspace(
    workspaceId: string,
    page: Keyset
  ): Promise<Keyed<ConversationRow>[]> {
    const order = [conversations.updatedAt, conversations.id]
    return this.db
      .select({
        ...getTableColumns(conversations),
        cursorAt: keysetTimestamp(conversations.updatedAt),
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.workspaceId, workspaceId),
          keysetAfter(order, page.after, "desc")
        )
      )
      .orderBy(...keysetOrder(order, "desc"))
      .limit(page.take)
  }

  async findInWorkspace(
    workspaceId: string,
    conversationId: string
  ): Promise<ConversationRow | null> {
    const [row] = await this.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.workspaceId, workspaceId)
        )
      )
      .limit(1)
    return row ?? null
  }

  /**
   * The row, held for the rest of the scope's transaction: a send, a retry
   * and a delete on one conversation take turns, so each sees the reply the
   * one before it started.
   */
  async lockInWorkspace(
    workspaceId: string,
    conversationId: string
  ): Promise<ConversationRow | null> {
    const [row] = await this.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.workspaceId, workspaceId)
        )
      )
      .limit(1)
      .for("update")
    return row ?? null
  }

  async insert(values: NewConversationRow): Promise<ConversationRow> {
    const [row] = await this.db.insert(conversations).values(values).returning()
    if (!row) throw new Error("Insert into conversations returned no row")
    return row
  }

  async update(
    workspaceId: string,
    conversationId: string,
    patch: Partial<Pick<NewConversationRow, "title" | "model">>
  ): Promise<ConversationRow | null> {
    const [row] = await this.db
      .update(conversations)
      .set({ ...patch, updatedAt: sql`now()` })
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.workspaceId, workspaceId)
        )
      )
      .returning()
    return row ?? null
  }

  /**
   * Marks it active now — a message was sent or a reply tried again — and
   * gives it `title` if it has none yet.
   */
  async touch(
    workspaceId: string,
    conversationId: string,
    title: string | null
  ): Promise<void> {
    await this.db
      .update(conversations)
      .set({
        updatedAt: sql`now()`,
        ...(title === null
          ? {}
          : { title: sql`coalesce(${conversations.title}, ${title})` }),
      })
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.workspaceId, workspaceId)
        )
      )
  }

  /** Deletes the row and returns it — null for an id that was not there. */
  async delete(
    workspaceId: string,
    conversationId: string
  ): Promise<ConversationRow | null> {
    const [row] = await this.db
      .delete(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.workspaceId, workspaceId)
        )
      )
      .returning()
    return row ?? null
  }
}
