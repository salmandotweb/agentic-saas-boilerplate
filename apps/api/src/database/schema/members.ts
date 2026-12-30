import { newUuid } from "@acme/shared/types/ids"
import { relations, sql } from "drizzle-orm"
import {
  foreignKey,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

import { memberRoleEnum } from "./enums.js"
import { users } from "./users.js"
import { workspaces } from "./workspaces.js"

/**
 * A person in a Workspace, with a role (scope 02). One row per user and
 * workspace, keyed by the pair: a Member has no id of its own. The owner's row
 * carries `owner`, and `workspaces.owner_id` names the same User.
 */
export const members = pgTable(
  "members",
  {
    workspaceId: uuid().notNull(),
    userId: uuid().notNull(),
    role: memberRoleEnum().notNull().default("viewer"),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: "members_pkey",
      columns: [table.workspaceId, table.userId],
    }),
    foreignKey({
      name: "members_workspace_id_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "members_user_id_fkey",
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    index("members_user_id_idx").on(table.userId),
  ]
)

/**
 * Pending offers of membership (scope 02). The token is only ever stored
 * hashed. A row stays after it is accepted, revoked or expired so the team
 * page can show what happened.
 */
export const invitations = pgTable(
  "invitations",
  {
    id: uuid().primaryKey().$defaultFn(newUuid),
    workspaceId: uuid().notNull(),
    /** Lowercased at write time; the accepting session must own the address. */
    email: text().notNull(),
    role: memberRoleEnum().notNull().default("viewer"),
    tokenHash: text().notNull(),
    /** Set to null when the inviting account is deleted. */
    invitedBy: uuid(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    acceptedAt: timestamp({ withTimezone: true }),
    acceptedBy: uuid(),
    revokedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "invitations_workspace_id_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "invitations_invited_by_fkey",
      columns: [table.invitedBy],
      foreignColumns: [users.id],
    }).onDelete("set null"),
    foreignKey({
      name: "invitations_accepted_by_fkey",
      columns: [table.acceptedBy],
      foreignColumns: [users.id],
    }).onDelete("set null"),
    uniqueIndex("invitations_token_hash_key").on(table.tokenHash),
    /** One live offer per address; resend reuses the row, revoke frees it. */
    uniqueIndex("invitations_workspace_id_email_pending_key")
      .on(table.workspaceId, table.email)
      .where(sql`accepted_at is null and revoked_at is null`),
    index("invitations_workspace_id_created_at_idx").on(
      table.workspaceId,
      table.createdAt.desc()
    ),
  ]
)

export const membersRelations = relations(members, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [members.workspaceId],
    references: [workspaces.id],
  }),
  user: one(users, {
    fields: [members.userId],
    references: [users.id],
  }),
}))

export type MemberRow = typeof members.$inferSelect
export type NewMemberRow = typeof members.$inferInsert
export type InvitationRow = typeof invitations.$inferSelect
export type NewInvitationRow = typeof invitations.$inferInsert
