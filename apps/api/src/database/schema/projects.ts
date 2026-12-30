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
 * The example tenant resource (scope 03): copy this table, its module and its
 * screens when you add your own. It shows the house rules for a
 * workspace-scoped table — `workspace_id` leading every index, a cascading
 * foreign key, a per-workspace unique slug, a soft archive by timestamp.
 */
export const projects = pgTable(
  "projects",
  {
    id: uuid().primaryKey().$defaultFn(newUuid),
    workspaceId: uuid().notNull(),
    name: text().notNull(),
    /** Unique per workspace, `[a-z0-9-]{2,48}`; never a reserved segment. */
    slug: text().notNull(),
    description: text(),
    /** Set to null when the creating account is deleted. */
    createdBy: uuid(),
    archivedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("projects_workspace_id_id_key").on(table.workspaceId, table.id),
    foreignKey({
      name: "projects_workspace_id_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "projects_created_by_fkey",
      columns: [table.createdBy],
      foreignColumns: [users.id],
    }).onDelete("set null"),
    uniqueIndex("projects_workspace_id_slug_key").on(
      table.workspaceId,
      table.slug
    ),
    index("projects_workspace_id_created_at_idx").on(
      table.workspaceId,
      table.createdAt.desc()
    ),
  ]
)

export const projectsRelations = relations(projects, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [projects.workspaceId],
    references: [workspaces.id],
  }),
}))

export type ProjectRow = typeof projects.$inferSelect
export type NewProjectRow = typeof projects.$inferInsert
