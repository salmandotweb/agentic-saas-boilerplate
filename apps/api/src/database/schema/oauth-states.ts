import { newUuid } from "@acme/shared/types/ids"
import {
  foreignKey,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"
import { oauthProviderEnum } from "./enums.js"
import { users } from "./users.js"

export const oauthStates = pgTable(
  "oauth_states",
  {
    id: uuid().primaryKey().$defaultFn(newUuid),
    stateHash: text().notNull(),
    cookieHash: text().notNull(),
    provider: oauthProviderEnum().notNull(),
    linkUserId: uuid(),
    nextPath: text(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    consumedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("oauth_states_state_hash_key").on(table.stateHash),
    foreignKey({
      name: "oauth_states_link_user_id_fkey",
      columns: [table.linkUserId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
)
export type OAuthStateRow = typeof oauthStates.$inferSelect
export type NewOAuthStateRow = typeof oauthStates.$inferInsert
