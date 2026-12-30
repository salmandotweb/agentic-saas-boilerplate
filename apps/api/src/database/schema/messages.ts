import type { MessagePart } from "@acme/shared/schemas"
import { newUuid } from "@acme/shared/types/ids"
import { relations, sql } from "drizzle-orm"
import {
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

import { conversations } from "./conversations.js"
import { messageRoleEnum, messageStateEnum } from "./enums.js"
import { users } from "./users.js"
import { workspaces } from "./workspaces.js"

/**
 * Chat messages (scope 11, ADR-014): one turn of a conversation. A Member's
 * message is written `completed`; the model's reply to it is `queued` until
 * the worker claims it, `streaming` while the model writes it, then
 * `completed`, `failed` or `cancelled`, never to move again.
 *
 * A reply's row is also the month's usage (`chatMessagesPerMonth`), so it
 * outlives its conversation: deleting one strips its replies to their usage
 * and leaves them with no `conversation_id`.
 */
export const messages = pgTable(
  "messages",
  {
    id: uuid().primaryKey().$defaultFn(newUuid),
    workspaceId: uuid().notNull(),
    /** Null once its conversation is deleted: a reply kept for its usage alone. */
    conversationId: uuid(),
    role: messageRoleEnum().notNull(),
    state: messageStateEnum().notNull(),
    /** The message in order: text, and the tool calls between it. */
    parts: jsonb().$type<MessagePart[]>().notNull().default([]),
    /** The `provider:model` binding a reply ran on; null for a Member's message. */
    model: text(),
    /** Why a reply failed, in words a reader can act on; null otherwise. */
    failure: text(),
    inputTokens: integer(),
    outputTokens: integer(),
    /** The message a reply answers; null for a Member's message. */
    replyTo: uuid(),
    /**
     * Who sent it — for a reply, the Member it answers, whose permissions its
     * tools run with. Set to null when that account is deleted.
     */
    createdBy: uuid(),
    /** Set by a Member's `cancel` on a `streaming` reply; the worker reads it. */
    cancelRequestedAt: timestamp({ withTimezone: true }),
    /** Set when a failed or stopped reply was tried again: it left the transcript. */
    supersededAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** When it settled. */
    completedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    // The target of `message_chunks`' and `reply_to`'s composite keys.
    uniqueIndex("messages_workspace_id_id_key").on(table.workspaceId, table.id),
    foreignKey({
      name: "messages_workspace_id_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    // Composite, so a message cannot name a conversation in another
    // Workspace. No action on delete: the service detaches a conversation's
    // replies before it deletes the conversation.
    foreignKey({
      name: "messages_conversation_id_fkey",
      columns: [table.workspaceId, table.conversationId],
      foreignColumns: [conversations.workspaceId, conversations.id],
    }),
    foreignKey({
      name: "messages_reply_to_fkey",
      columns: [table.workspaceId, table.replyTo],
      foreignColumns: [table.workspaceId, table.id],
    }),
    foreignKey({
      name: "messages_created_by_fkey",
      columns: [table.createdBy],
      foreignColumns: [users.id],
    }).onDelete("set null"),
    // The transcript, oldest first.
    index("messages_workspace_id_conversation_id_created_at_idx").on(
      table.workspaceId,
      table.conversationId,
      table.createdAt,
      table.id
    ),
    // The month's count of replies, for the plan limit.
    index("messages_workspace_id_role_created_at_idx").on(
      table.workspaceId,
      table.role,
      table.createdAt
    ),
    // One reply at a time per conversation (ADR-014): the history a reply is
    // given cannot change under it.
    uniqueIndex("messages_workspace_id_conversation_id_in_flight_key")
      .on(table.workspaceId, table.conversationId)
      .where(sql`${table.state} in ('queued', 'streaming')`),
  ]
)

export const messagesRelations = relations(messages, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [messages.workspaceId],
    references: [workspaces.id],
  }),
  conversation: one(conversations, {
    fields: [messages.conversationId],
    references: [conversations.id],
  }),
}))

export type MessageRow = typeof messages.$inferSelect
export type NewMessageRow = typeof messages.$inferInsert
