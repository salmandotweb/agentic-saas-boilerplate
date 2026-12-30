import { newUuid } from "@acme/shared/types/ids"
import { relations } from "drizzle-orm"
import {
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

import { users } from "./users.js"
import { workspaces } from "./workspaces.js"

/**
 * Chat conversations (scope 11): a Workspace's, readable by every Member. A
 * tenant table by the house rules — `workspace_id` leading every index, a
 * cascading foreign key to the Workspace, and row-level security from the
 * migration that creates it.
 */
export const conversations = pgTable(
  "conversations",
  {
    id: uuid().primaryKey().$defaultFn(newUuid),
    workspaceId: uuid().notNull(),
    /** Null until the first message, or a rename, gives it one. */
    title: text(),
    /** The `provider:model` binding its replies run on (`@acme/shared/constants/models`). */
    model: text().notNull(),
    /** Set to null when the account that started it is deleted. */
    createdBy: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** When it was last active: a message sent, a rename. The list's order. */
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // The target of `messages`' composite key, which keeps a message in its
    // conversation's Workspace.
    uniqueIndex("conversations_workspace_id_id_key").on(
      table.workspaceId,
      table.id
    ),
    foreignKey({
      name: "conversations_workspace_id_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "conversations_created_by_fkey",
      columns: [table.createdBy],
      foreignColumns: [users.id],
    }).onDelete("set null"),
    // The list: the most recently active first.
    index("conversations_workspace_id_updated_at_idx").on(
      table.workspaceId,
      table.updatedAt.desc(),
      table.id.desc()
    ),
  ]
)

export const conversationsRelations = relations(conversations, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [conversations.workspaceId],
    references: [workspaces.id],
  }),
}))

export type ConversationRow = typeof conversations.$inferSelect
export type NewConversationRow = typeof conversations.$inferInsert
