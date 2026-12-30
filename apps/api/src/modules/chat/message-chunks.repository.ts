import { Injectable } from "@nestjs/common"
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm"

import { tenantDb } from "../../common/tenant/tenant.storage.js"
import type { TenantDb } from "../../database/database.types.js"
import {
  type MessageChunkKind,
  type MessageChunkRow,
  messageChunks,
  messages,
} from "../../database/schema/index.js"

/** One stream event as the worker appends it. */
export interface NewChunk {
  seq: number
  kind: MessageChunkKind
  payload: Record<string, unknown>
}

/**
 * Every query against `message_chunks` (ADR-014), in the tenant scope's
 * transaction: the worker's short scopes to append and to clear, a stream's
 * short scopes to read. Scoped by `workspace_id` as well as by message.
 */
@Injectable()
export class MessageChunksRepository {
  private get db(): TenantDb {
    return tenantDb()
  }

  /** Appends a reply's next events, in the order given. */
  async append(
    workspaceId: string,
    messageId: string,
    chunks: readonly NewChunk[]
  ): Promise<void> {
    if (chunks.length === 0) return
    await this.db.insert(messageChunks).values(
      chunks.map((chunk) => ({
        workspaceId,
        messageId,
        seq: chunk.seq,
        kind: chunk.kind,
        payload: chunk.payload,
      }))
    )
  }

  /** The events past `after`, in order: what a stream relays next. */
  async listAfter(
    workspaceId: string,
    messageId: string,
    after: number,
    limit: number
  ): Promise<MessageChunkRow[]> {
    return this.db
      .select()
      .from(messageChunks)
      .where(
        and(
          eq(messageChunks.workspaceId, workspaceId),
          eq(messageChunks.messageId, messageId),
          gt(messageChunks.seq, after)
        )
      )
      .orderBy(asc(messageChunks.seq))
      .limit(limit)
  }

  /**
   * Every event a message has, in order: what a reply nobody is writing any
   * more is settled from (`partsOfStoredStream`).
   */
  async listForMessage(
    workspaceId: string,
    messageId: string
  ): Promise<MessageChunkRow[]> {
    return this.db
      .select()
      .from(messageChunks)
      .where(
        and(
          eq(messageChunks.workspaceId, workspaceId),
          eq(messageChunks.messageId, messageId)
        )
      )
      .orderBy(asc(messageChunks.seq))
  }

  /**
   * Whether a message's stream gained an event within the last `ms`, on the
   * database's clock: a worker that is still writing it. The sweep of
   * replies nobody is writing asks while it holds the reply's row
   * (`StuckRepliesService`), so no event arrives between the answer and the
   * settlement.
   */
  async writtenWithin(
    workspaceId: string,
    messageId: string,
    ms: number
  ): Promise<boolean> {
    const [row] = await this.db
      .select({ id: messageChunks.id })
      .from(messageChunks)
      .where(
        and(
          eq(messageChunks.workspaceId, workspaceId),
          eq(messageChunks.messageId, messageId),
          sql`${messageChunks.createdAt} > now() - make_interval(secs => ${ms / 1000})`
        )
      )
      .limit(1)
    return row !== undefined
  }

  /** The last position written for a message; 0 when it has none. */
  async lastSeq(workspaceId: string, messageId: string): Promise<number> {
    const [row] = await this.db
      .select({ seq: sql<number>`coalesce(max(${messageChunks.seq}), 0)::int` })
      .from(messageChunks)
      .where(
        and(
          eq(messageChunks.workspaceId, workspaceId),
          eq(messageChunks.messageId, messageId)
        )
      )
    return row?.seq ?? 0
  }

  /** Removes a message's events: on settlement, and when a reply starts over. */
  async deleteForMessage(
    workspaceId: string,
    messageId: string
  ): Promise<void> {
    await this.db
      .delete(messageChunks)
      .where(
        and(
          eq(messageChunks.workspaceId, workspaceId),
          eq(messageChunks.messageId, messageId)
        )
      )
  }

  /**
   * Removes every event of a conversation's messages, before the
   * conversation is deleted: a settled reply has none, and this is what
   * makes that true of a deletion whatever a delivery left behind — the
   * replies' rows outlive the conversation, so no cascade would take them.
   */
  async deleteForConversation(
    workspaceId: string,
    conversationId: string
  ): Promise<void> {
    await this.db.delete(messageChunks).where(
      and(
        eq(messageChunks.workspaceId, workspaceId),
        inArray(
          messageChunks.messageId,
          this.db
            .select({ id: messages.id })
            .from(messages)
            .where(
              and(
                eq(messages.workspaceId, workspaceId),
                eq(messages.conversationId, conversationId)
              )
            )
        )
      )
    )
  }
}
