import { newUuid } from "@acme/shared/types/ids"
import {
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

import { authTokenKindEnum, oauthProviderEnum } from "./enums.js"
import { users } from "./users.js"

/**
 * Browser sessions (scope 01). The cookie carries a random 32-byte secret;
 * only its SHA-256 is stored, so a database leak cannot be replayed as a
 * login. Expiry slides — see `modules/auth/core/session-token.ts`.
 */
export const sessions = pgTable(
  "sessions",
  {
    id: uuid().primaryKey().$defaultFn(newUuid),
    userId: uuid().notNull(),
    secretHash: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    ip: text(),
    userAgent: text(),
    revokedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "sessions_user_id_fkey",
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    uniqueIndex("sessions_secret_hash_key").on(table.secretHash),
    index("sessions_user_id_idx").on(table.userId),
  ]
)

/**
 * Linked OAuth identities (scope 01): the GitHub and Google accounts a User
 * signs in with, one row per provider account. An account with no password
 * keeps its last one (`AuthService.unlinkIdentity`).
 */
export const userIdentities = pgTable(
  "user_identities",
  {
    id: uuid().primaryKey().$defaultFn(newUuid),
    userId: uuid().notNull(),
    provider: oauthProviderEnum().notNull(),
    providerUserId: text().notNull(),
    /** Email the provider reported at link time (informational only). */
    email: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "user_identities_user_id_fkey",
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    uniqueIndex("user_identities_provider_provider_user_id_key").on(
      table.provider,
      table.providerUserId
    ),
    index("user_identities_user_id_idx").on(table.userId),
  ]
)

/**
 * Emailed single-use tokens: email verification and password reset (scope
 * 01). Like a session secret, the plaintext leaves once, in the
 * link, and only its SHA-256 is stored. Consuming one sets `consumed_at` in
 * the same guarded `UPDATE` that checks it is unconsumed and unexpired, so a
 * second use fails. No `workspace_id`: a token belongs to a User.
 */
export const authTokens = pgTable(
  "auth_tokens",
  {
    id: uuid().primaryKey().$defaultFn(newUuid),
    userId: uuid().notNull(),
    kind: authTokenKindEnum().notNull(),
    tokenHash: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    consumedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "auth_tokens_user_id_fkey",
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    // Verify and reset find a token by its hash.
    uniqueIndex("auth_tokens_token_hash_key").on(table.tokenHash),
    // A completed reset retires the account's other open reset tokens.
    index("auth_tokens_user_id_kind_idx").on(table.userId, table.kind),
  ]
)

/**
 * Failed sign-ins, per address (scope 01 § Rate limiting and lockout): the
 * window behind `authConfig.loginAttempts`. One row per failure for the
 * lowercased address, whether or not an account uses it — there is no
 * `user_id`, so the table cannot answer who has an account. A sign-in holds a
 * row while its password is checked and drops it when the password is right
 * (`AuthRepository.reserveLoginAttempt`), so no more checks than the limit
 * run per address per window. Rows past the window carry no value.
 */
export const loginAttempts = pgTable(
  "login_attempts",
  {
    id: uuid().primaryKey().$defaultFn(newUuid),
    /** Lowercased at write time, like `users.email`. */
    email: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // The count: one address's failures since the window's start.
    index("login_attempts_email_created_at_idx").on(
      table.email,
      table.createdAt
    ),
  ]
)

export type SessionRow = typeof sessions.$inferSelect
export type NewSessionRow = typeof sessions.$inferInsert
export type UserIdentityRow = typeof userIdentities.$inferSelect
export type NewUserIdentityRow = typeof userIdentities.$inferInsert
export type AuthTokenRow = typeof authTokens.$inferSelect
export type NewAuthTokenRow = typeof authTokens.$inferInsert
export type LoginAttemptRow = typeof loginAttempts.$inferSelect
export type NewLoginAttemptRow = typeof loginAttempts.$inferInsert
