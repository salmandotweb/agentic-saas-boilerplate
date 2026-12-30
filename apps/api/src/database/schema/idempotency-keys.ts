import { newUuid } from "@acme/shared/types/ids"
import {
  foreignKey,
  index,
  integer,
  json,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

import { workspaces } from "./workspaces.js"

/**
 * The answers to `POST`s sent with an `Idempotency-Key` (architecture 04 §
 * Idempotency): infrastructure owned by `common`, not a product record. One
 * row per `(workspace_id, key)`, written by `IdempotencyInterceptor` in the
 * request's own tenant transaction, beside the change it answers, so a
 * request that rolls back — a refusal, a failed audit write — leaves no row
 * and its retry runs again. A row past `expires_at`
 * counts as absent: the next request with its key takes it over, and the
 * worker's hourly prune deletes the ones nobody asked for again.
 */
export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    id: uuid().primaryKey().$defaultFn(newUuid),
    workspaceId: uuid().notNull(),
    /** The client's key, verbatim: 1–255 visible ASCII characters. */
    key: text().notNull(),
    /**
     * SHA-256, hex, over the caller, the method, the path and the body
     * (`requestHash`): the same key with another hash is
     * `409 idempotency_mismatch`.
     */
    requestHash: text().notNull(),
    responseStatus: integer().notNull(),
    /**
     * The body the first attempt sent, replayed as it was: the route's own
     * response schema governs it (`invitationSchema` in an envelope, for the
     * invite). `json`, not the house `jsonb`, because `jsonb` reorders object
     * keys and a replay must be byte for byte the first answer. Null for a
     * response with no body.
     */
    responseBody: json().$type<unknown>(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "idempotency_keys_workspace_id_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    // A key is the Workspace's: the lookup, and the conflict target of the
    // insert that takes over an expired row.
    uniqueIndex("idempotency_keys_workspace_id_key_key").on(
      table.workspaceId,
      table.key
    ),
    // The prune of expired rows (`prune-idempotency-keys`): a Workspace's
    // rows past a time, and the lookup of the Workspaces that have any.
    index("idempotency_keys_workspace_id_expires_at_idx").on(
      table.workspaceId,
      table.expiresAt
    ),
  ]
)

export type IdempotencyKeyRow = typeof idempotencyKeys.$inferSelect
export type NewIdempotencyKeyRow = typeof idempotencyKeys.$inferInsert
