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

import { billingIntervalEnum, billingStatusEnum } from "./enums.js"
import { users } from "./users.js"

/**
 * The tenant root (scope 02, ADR-005). Everything below it — Projects, the
 * audit log, service tokens — carries `workspace_id`, and `workspace_id`
 * leads every index on a workspace-scoped table.
 */
export const workspaces = pgTable(
  "workspaces",
  {
    id: uuid().primaryKey().$defaultFn(newUuid),
    name: text().notNull(),
    /**
     * Globally unique `[a-z0-9-]{2,48}`; names the Workspace in the switcher
     * and invitations, never a path segment (ADR-006).
     */
    slug: text().notNull(),
    /** One of `PLAN`; billing writes it from the provider's webhook (architecture 11). */
    plan: text().notNull().default("free"),
    /**
     * The billing provider's customer, once a checkout has made one: the
     * portal opens on it (ADR-011).
     */
    billingCustomerId: text(),
    /** The subscription behind a paid plan; null before the first. */
    billingSubscriptionId: text(),
    /** As the provider's last webhook reported it; `none` before the first. */
    billingStatus: billingStatusEnum().notNull().default("none"),
    /** How often the subscription renews; null without one. */
    billingInterval: billingIntervalEnum(),
    /** When the paid period ends: its renewal, or the end of a cancelled one. */
    currentPeriodEnd: timestamp({ withTimezone: true }),
    /** The one `owner` Member; changes only through ownership transfer. */
    ownerId: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "workspaces_owner_id_fkey",
      columns: [table.ownerId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    uniqueIndex("workspaces_slug_key").on(table.slug),
    index("workspaces_owner_id_idx").on(table.ownerId),
    // A webhook that names only its subscription finds the Workspace by it.
    uniqueIndex("workspaces_billing_subscription_id_key").on(
      table.billingSubscriptionId
    ),
    index("workspaces_billing_customer_id_idx").on(table.billingCustomerId),
  ]
)

export const workspacesRelations = relations(workspaces, ({ one }) => ({
  owner: one(users, {
    fields: [workspaces.ownerId],
    references: [users.id],
  }),
}))

export type WorkspaceRow = typeof workspaces.$inferSelect
export type NewWorkspaceRow = typeof workspaces.$inferInsert
