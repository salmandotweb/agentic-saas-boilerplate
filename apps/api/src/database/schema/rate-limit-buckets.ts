import { sql } from "drizzle-orm"
import {
  check,
  index,
  integer,
  pgTable,
  timestamp,
  varchar,
} from "drizzle-orm/pg-core"

/** Global request counters: no tenant data or credential is stored here. */
export const rateLimitBuckets = pgTable(
  "rate_limit_buckets",
  {
    key: varchar({ length: 64 }).primaryKey(),
    totalHits: integer().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    check("rate_limit_buckets_total_hits_check", sql`${table.totalHits} >= 1`),
    index("rate_limit_buckets_expires_at_idx").on(table.expiresAt),
  ]
)

export type RateLimitBucketRow = typeof rateLimitBuckets.$inferSelect
export type NewRateLimitBucketRow = typeof rateLimitBuckets.$inferInsert
