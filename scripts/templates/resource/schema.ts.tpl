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
 * __Humans__: a tenant table by the house rules — `workspace_id` leading
 * every index, a cascading foreign key to the Workspace, and row-level
 * security from the migration that creates it. Add a column here, then
 * `pnpm --filter api db:generate --name <change>` and review the SQL.
 */
export const __camels__ = pgTable(
  "__snakes__",
  {
    id: uuid().primaryKey().$defaultFn(newUuid),
    workspaceId: uuid().notNull(),
    name: text().notNull(),
    /** Set to null when the creating account is deleted. */
    createdBy: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("__snakes___workspace_id_id_key").on(
      table.workspaceId,
      table.id
    ),
    foreignKey({
      name: "__snakes___workspace_id_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "__snakes___created_by_fkey",
      columns: [table.createdBy],
      foreignColumns: [users.id],
    }).onDelete("set null"),
    index("__snakes___workspace_id_created_at_idx").on(
      table.workspaceId,
      table.createdAt.desc()
    ),
  ]
)

export const __camels__Relations = relations(__camels__, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [__camels__.workspaceId],
    references: [workspaces.id],
  }),
}))

export type __Pascal__Row = typeof __camels__.$inferSelect
export type New__Pascal__Row = typeof __camels__.$inferInsert
