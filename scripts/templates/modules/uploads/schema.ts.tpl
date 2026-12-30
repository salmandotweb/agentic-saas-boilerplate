import { newUuid } from "@acme/shared/types/ids"
import { relations } from "drizzle-orm"
import {
  bigint,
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
 * Uploads: the files a Workspace owns (`docs/modules/uploads.md`). The row
 * is the file's record; its bytes are in the storage bucket, under a key
 * derived from the two ids (`core/object-key.ts`), so no column holds a path
 * a caller could have chosen.
 *
 * A row is written when a Member asks to upload (`confirmedAt` null: the
 * bytes may not have arrived) and confirmed once the API has seen the
 * object in storage. A tenant table by the house rules — `workspace_id`
 * leading every index, a cascading foreign key to the Workspace, and
 * row-level security from the migration that creates it.
 */
export const uploads = pgTable(
  "uploads",
  {
    id: uuid().primaryKey().$defaultFn(newUuid),
    workspaceId: uuid().notNull(),
    /** The file's name as its uploader had it; shown, never used as a path. */
    name: text().notNull(),
    contentType: text().notNull(),
    /** Declared when the upload starts, and what storage must hold at confirm. */
    sizeBytes: bigint({ mode: "number" }).notNull(),
    /** Null until the object has been seen in storage. */
    confirmedAt: timestamp({ withTimezone: true }),
    /** Set to null when the creating account is deleted. */
    createdBy: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("uploads_workspace_id_id_key").on(table.workspaceId, table.id),
    foreignKey({
      name: "uploads_workspace_id_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "uploads_created_by_fkey",
      columns: [table.createdBy],
      foreignColumns: [users.id],
    }).onDelete("set null"),
    index("uploads_workspace_id_created_at_idx").on(
      table.workspaceId,
      table.createdAt.desc()
    ),
  ]
)

export const uploadsRelations = relations(uploads, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [uploads.workspaceId],
    references: [workspaces.id],
  }),
}))

export type UploadRow = typeof uploads.$inferSelect
export type NewUploadRow = typeof uploads.$inferInsert
