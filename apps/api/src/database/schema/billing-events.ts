import {
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core"

import { workspaces } from "./workspaces.js"

/**
 * The billing provider's webhooks, each its type and the ids it names
 * (`storedEventPayload`; scope 06, ADR-011). A delivery is stored before
 * anything acts on it, keyed by the provider's `webhook-id`, so a redelivery
 * of the same event is the same row and is applied once; the `billing` queue
 * then applies it in the Workspace's tenant scope.
 *
 * Not a tenant table: a webhook arrives with no session and no scope, and
 * which Workspace it concerns is only known once its body is read. The
 * billing module alone reads and writes it (architecture 11).
 */
export const billingEvents = pgTable(
  "billing_events",
  {
    /** The provider's `webhook-id`. */
    id: text().primaryKey(),
    /** The event's type, e.g. `subscription.active`. */
    type: text().notNull(),
    /** The Workspace it concerns, once resolved; null when none could be. */
    workspaceId: uuid(),
    /** The ids the event names (`storedEventPayload`), never the customer. */
    payload: jsonb().$type<Record<string, unknown>>().notNull(),
    receivedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** When the worker applied it; null until then. */
    processedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: "billing_events_workspace_id_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("set null"),
    index("billing_events_received_at_idx").on(table.receivedAt),
  ]
)

export type BillingEventRow = typeof billingEvents.$inferSelect
export type NewBillingEventRow = typeof billingEvents.$inferInsert
