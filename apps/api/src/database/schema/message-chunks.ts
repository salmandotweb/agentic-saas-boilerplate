import type { ChatStreamEvent } from "@acme/shared/constants/enums"
import { newUuid } from "@acme/shared/types/ids"
import { sql } from "drizzle-orm"
import {
  check,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

import { messages } from "./messages.js"
import { workspaces } from "./workspaces.js"

/** The stream events that are stored: every one but `done`. */
export type MessageChunkKind = Exclude<ChatStreamEvent, "done">

/**
 * A reply's stream while it is being written (ADR-014): infrastructure, not
 * a product record. The worker appends one row per event, numbered by `seq`
 * within its message; `GET /messages/:messageId/stream` relays the rows past
 * a reader's position. When the reply settles the message row holds the
 * whole of it and these rows are deleted in the same transaction, so a row
 * here lives for the seconds a reply takes.
 */
export const messageChunks = pgTable(
  "message_chunks",
  {
    id: uuid().primaryKey().$defaultFn(newUuid),
    workspaceId: uuid().notNull(),
    messageId: uuid().notNull(),
    /** The event's position in its message's stream, from 1. */
    seq: integer().notNull(),
    kind: text().$type<MessageChunkKind>().notNull(),
    /** The event's data: `chatStreamDataSchemas[kind]`. */
    payload: jsonb().$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "message_chunks_workspace_id_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "message_chunks_message_id_fkey",
      columns: [table.workspaceId, table.messageId],
      foreignColumns: [messages.workspaceId, messages.id],
    }).onDelete("cascade"),
    // A reader's query, and what makes a position unique.
    uniqueIndex("message_chunks_workspace_id_message_id_seq_key").on(
      table.workspaceId,
      table.messageId,
      table.seq
    ),
    check(
      "message_chunks_kind_check",
      sql`${table.kind} in ('text', 'tool_call', 'tool_result', 'reset')`
    ),
  ]
)

export type MessageChunkRow = typeof messageChunks.$inferSelect
export type NewMessageChunkRow = typeof messageChunks.$inferInsert
