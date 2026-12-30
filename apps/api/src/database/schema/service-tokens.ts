import { newUuid } from "@acme/shared/types/ids"
import type { ServiceTokenScope } from "@acme/shared/schemas"
import {
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"
import { users } from "./users.js"
import { workspaces } from "./workspaces.js"

export const serviceTokens = pgTable(
  "service_tokens",
  {
    id: uuid().primaryKey().$defaultFn(newUuid),
    workspaceId: uuid().notNull(),
    name: text().notNull(),
    secretHash: text().notNull(),
    scopes: jsonb().$type<ServiceTokenScope[]>().notNull(),
    createdBy: uuid().notNull(),
    revokedBy: uuid(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    revokedAt: timestamp({ withTimezone: true }),
    lastUsedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "service_tokens_workspace_id_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "service_tokens_created_by_fkey",
      columns: [table.createdBy],
      foreignColumns: [users.id],
    }),
    foreignKey({
      name: "service_tokens_revoked_by_fkey",
      columns: [table.revokedBy],
      foreignColumns: [users.id],
    }),
    uniqueIndex("service_tokens_workspace_id_secret_hash_key").on(
      table.workspaceId,
      table.secretHash
    ),
    index("service_tokens_workspace_id_created_at_idx").on(
      table.workspaceId,
      table.createdAt
    ),
  ]
)
export type ServiceTokenRow = typeof serviceTokens.$inferSelect
export type NewServiceTokenRow = typeof serviceTokens.$inferInsert
