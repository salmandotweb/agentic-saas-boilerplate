import { newUuid } from "@acme/shared/types/ids"
import { sql } from "drizzle-orm"
import {
  boolean,
  foreignKey,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

/**
 * Accounts that can sign in (scope 01). Not a tenant table: it is reached
 * only through the auth repository with explicit predicates, never through a
 * workspace scope. A Member is a user's membership of one Workspace; the user
 * row is the person.
 */
export const users = pgTable(
  "users",
  {
    id: uuid().primaryKey().$defaultFn(newUuid),
    /** Lowercased at write time; unique across live and soft-deleted rows. */
    email: text().notNull(),
    emailVerifiedAt: timestamp({ withTimezone: true }),
    name: text().notNull(),
    avatarUrl: text(),
    /**
     * Argon2id digest of the password. Null for an account that has only
     * ever signed in through OAuth.
     */
    passwordHash: text(),
    /**
     * Soft delete: the row stays so every `actor_id` in the audit log keeps
     * resolving. Personal data is scrubbed and credentials removed; the log
     * shows the name the event was written with.
     */
    deletedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("users_email_key").on(sql`lower(${table.email})`)]
)

/** Per-user preferences (scope 08). One optional row, created on first write. */
export const userPreferences = pgTable(
  "user_preferences",
  {
    userId: uuid().primaryKey(),
    /** One of `THEME`: `system` | `light` | `dark`. */
    theme: text().notNull().default("system"),
    /** IANA zone name; null means "use the browser's zone". */
    timezone: text(),
    sidebarCollapsed: boolean().notNull().default(false),
    /** Where the app returns to. No foreign key: a stale id simply misses. */
    lastWorkspaceId: uuid(),
    /** When the onboarding card was dismissed; its steps are derived, never stored. */
    onboardingDismissedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "user_preferences_user_id_fkey",
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
)

export type UserRow = typeof users.$inferSelect
export type NewUserRow = typeof users.$inferInsert
export type UserPreferencesRow = typeof userPreferences.$inferSelect
export type NewUserPreferencesRow = typeof userPreferences.$inferInsert
