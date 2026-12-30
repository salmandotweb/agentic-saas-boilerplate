import { newUuid } from "@acme/shared/types/ids"
import {
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core"

import { actorTypeEnum } from "./enums.js"
import { workspaces } from "./workspaces.js"

/**
 * The audit log (scope 04, ADR-009): who did what in a Workspace, and when.
 *
 * **Append only.** Nothing in the codebase updates or deletes a row — there
 * is no `updated_at` because there is no update — and a trigger refuses both
 * (the migration that creates the table). A correction is a new row. A log
 * that can be edited after the fact records nothing.
 *
 * `actor_id` is deliberately a bare uuid with no foreign key: it points at a
 * user, a service token or nothing at all depending on `actor_type`, and the
 * log must survive either of those rows being deleted. The actor's name is
 * read at list time: a gone account reads as "Former member".
 */
export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid().primaryKey().$defaultFn(newUuid),
    workspaceId: uuid().notNull(),
    actorType: actorTypeEnum().notNull(),
    /** The user id, the service token id, or null when `actor_type = 'system'`. */
    actorId: uuid(),
    /** Dotted event name from `AUDIT_EVENT`: `member.invited`, `project.created`. */
    event: text().notNull(),
    /** Event-specific detail. Never a secret and never personal data. */
    payload: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "audit_events_workspace_id_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    // The list: a Workspace's events, newest first, the id breaking ties.
    index("audit_events_workspace_id_created_at_idx").on(
      table.workspaceId,
      table.createdAt.desc(),
      table.id.desc()
    ),
    // The `?event=` filter.
    index("audit_events_workspace_id_event_created_at_idx").on(
      table.workspaceId,
      table.event,
      table.createdAt.desc()
    ),
  ]
)

export type AuditEventRow = typeof auditEvents.$inferSelect
export type NewAuditEventRow = typeof auditEvents.$inferInsert
