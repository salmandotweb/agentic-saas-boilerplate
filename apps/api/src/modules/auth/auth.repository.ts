import { Injectable } from "@nestjs/common"
import {
  and,
  asc,
  eq,
  getTableColumns,
  gt,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  sql,
} from "drizzle-orm"

import type { Database, Db, TenantDb } from "../../database/database.types.js"
import { InjectDatabase } from "../../database/inject-database.decorator.js"
import {
  type Keyed,
  type Keyset,
  keysetAfter,
  keysetOrder,
  keysetTimestamp,
} from "../../database/keyset.js"
import {
  type AuthTokenRow,
  authTokens,
  loginAttempts,
  type NewAuthTokenRow,
  type NewSessionRow,
  type NewUserPreferencesRow,
  type NewUserRow,
  sessions,
  type SessionRow,
  userIdentities,
  userPreferences,
  type UserPreferencesRow,
  users,
  type UserRow,
  oauthStates,
  type NewOAuthStateRow,
  type NewUserIdentityRow,
} from "../../database/schema/index.js"
import type { EmailedTokenKind } from "./core/auth-token.js"
import { loginWindowStart, mayAttemptSignIn } from "./core/login-lockout.js"

/**
 * What `reserveLoginAttempt` answers: the row held for this check, or the
 * address's in-window failures, oldest first, when it has no room for one.
 */
export type LoginReservation =
  { reserved: string } | { refused: readonly Date[] }

/** What spending a `verify_email` token did (`verifyEmailWithToken`). */
export interface EmailVerification {
  userId: string
  /**
   * The account, now verified, when this token is the one that verified its
   * address; null when an earlier link already had.
   */
  firstVerified: UserRow | null
}

/**
 * Every query the auth module makes. Repositories are the only files allowed
 * to import the Drizzle schema, so a column rename has one blast radius.
 */
@Injectable()
export class AuthRepository {
  constructor(@InjectDatabase() private readonly db: Database) {}

  async storeOAuthState(values: NewOAuthStateRow) {
    await this.db
      .delete(oauthStates)
      .where(lt(oauthStates.expiresAt, new Date()))
    await this.db.insert(oauthStates).values(values)
  }

  async consumeOAuthState(
    stateHash: string,
    cookieHash: string,
    provider: NewOAuthStateRow["provider"]
  ) {
    const [row] = await this.db
      .update(oauthStates)
      .set({ consumedAt: new Date() })
      .where(
        and(
          eq(oauthStates.stateHash, stateHash),
          eq(oauthStates.cookieHash, cookieHash),
          eq(oauthStates.provider, provider),
          isNull(oauthStates.consumedAt),
          sql`${oauthStates.expiresAt} > now()`
        )
      )
      .returning()
    return row ?? null
  }

  async findIdentity(
    provider: NewUserIdentityRow["provider"],
    providerUserId: string,
    db: Db
  ) {
    const [row] = await db
      .select()
      .from(userIdentities)
      .where(
        and(
          eq(userIdentities.provider, provider),
          eq(userIdentities.providerUserId, providerUserId)
        )
      )
      .limit(1)
    return row ?? null
  }

  async listIdentities(userId: string, db: Db = this.db) {
    return db
      .select()
      .from(userIdentities)
      .where(eq(userIdentities.userId, userId))
      .orderBy(asc(userIdentities.createdAt))
  }

  async insertIdentity(values: NewUserIdentityRow, db: Db) {
    await db.insert(userIdentities).values(values)
  }

  async removeIdentity(userId: string, identityId: string, db: Db) {
    await db
      .delete(userIdentities)
      .where(
        and(
          eq(userIdentities.userId, userId),
          eq(userIdentities.id, identityId)
        )
      )
  }

  async lockOAuthAccount(email: string, providerKey: string, db: Db) {
    for (const lock of [
      `oauth:email:${email}`,
      `oauth:identity:${providerKey}`,
    ].sort()) {
      await db.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${lock}, 0))`
      )
    }
    const [row] = await db
      .select()
      .from(users)
      .where(
        and(sql`lower(${users.email}) = ${email}`, isNull(users.deletedAt))
      )
      .limit(1)
      .for("update")
    return row ?? null
  }

  /** Case-insensitive, and never returns a soft-deleted account. */
  async findLiveUserByEmail(email: string): Promise<UserRow | null> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(
        and(
          sql`lower(${users.email}) = lower(${email})`,
          isNull(users.deletedAt)
        )
      )
      .limit(1)
    return row ?? null
  }

  async findLiveUserById(id: string): Promise<UserRow | null> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(and(eq(users.id, id), isNull(users.deletedAt)))
      .limit(1)
    return row ?? null
  }

  /** `db` is sign-up's transaction, which also creates the User's home. */
  async insertUser(values: NewUserRow, db: Db = this.db): Promise<UserRow> {
    const [row] = await db.insert(users).values(values).returning()
    if (!row) throw new Error("Insert into users returned no row")
    return row
  }

  async insertSession(
    values: NewSessionRow,
    db: Db = this.db
  ): Promise<SessionRow> {
    const [row] = await db.insert(sessions).values(values).returning()
    if (!row) throw new Error("Insert into sessions returned no row")
    return row
  }

  /** A live session is unrevoked and unexpired; expiry is compared in SQL. */
  async findLiveSessionByHash(secretHash: string): Promise<SessionRow | null> {
    const [row] = await this.db
      .select()
      .from(sessions)
      .where(
        and(
          eq(sessions.secretHash, secretHash),
          isNull(sessions.revokedAt),
          sql`${sessions.expiresAt} > now()`
        )
      )
      .limit(1)
    return row ?? null
  }

  /**
   * Writes `last_seen_at`, and a pushed-out `expires_at` when the sliding
   * window renews (`shouldRenew`).
   */
  async touchSession(
    id: string,
    values: { lastSeenAt: Date; expiresAt?: Date }
  ): Promise<void> {
    await this.db.update(sessions).set(values).where(eq(sessions.id, id))
  }

  /** Sign-out path: the caller holds the cookie secret, not the session id. */
  async revokeSessionByHash(secretHash: string): Promise<void> {
    await this.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(
        and(eq(sessions.secretHash, secretHash), isNull(sessions.revokedAt))
      )
  }

  /** "Sign out everywhere": every live session of the User, this one included. */
  async revokeAllSessionsFor(userId: string): Promise<void> {
    await this.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
  }

  /**
   * Revokes the User's oldest live sessions past the newest `keep`, so the
   * twenty-first sign-in evicts the first (`maxSessionsPerUser`, architecture
   * 02). "Oldest" is by creation: the one signed in longest ago goes.
   */
  async evictSessionsBeyond(
    userId: string,
    keep: number,
    db: Db = this.db
  ): Promise<void> {
    const beyond = db
      .select({ id: sessions.id })
      .from(sessions)
      .where(liveSessionOf(userId))
      .orderBy(...keysetOrder([sessions.createdAt, sessions.id], "desc"))
      .offset(keep)
    await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(inArray(sessions.id, beyond))
  }

  /** `GET /auth/sessions`: the User's live sessions, newest first, one page. */
  async listLiveSessions(
    userId: string,
    page: Keyset
  ): Promise<Keyed<SessionRow>[]> {
    const order = [sessions.createdAt, sessions.id]
    return this.db
      .select({
        ...getTableColumns(sessions),
        cursorAt: keysetTimestamp(sessions.createdAt),
      })
      .from(sessions)
      .where(and(liveSessionOf(userId), keysetAfter(order, page.after, "desc")))
      .orderBy(...keysetOrder(order, "desc"))
      .limit(page.take)
  }

  /**
   * Ends one of the User's own live sessions. False when there is none by
   * that id for this User — another account's, an ended one, or none at all:
   * the same answer, so an id says nothing about someone else's sessions.
   */
  async revokeSessionOf(userId: string, sessionId: string): Promise<boolean> {
    const revoked = await this.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.id, sessionId), liveSessionOf(userId)))
      .returning({ id: sessions.id })
    return revoked.length > 0
  }

  /**
   * Holds one sign-in check for `email` in the lockout window (scope 01), or
   * refuses when the address already has `loginAttempts.limit` failures in
   * it. The count and the write run under a transaction-scoped advisory lock
   * on the address, so two checks cannot both take the last room, and the
   * address's rows past the window are pruned first. The row it writes is
   * the failure this check will be unless the password is right, when the
   * caller drops it (`releaseLoginAttempt`): so no more than the limit of
   * password checks run or have failed per address per window, however many
   * arrive at once. The Argon2id check itself runs outside the lock.
   */
  async reserveLoginAttempt(
    email: string,
    now: Date
  ): Promise<LoginReservation> {
    const since = loginWindowStart(now)
    const lockKey = `login_attempts:${email}`
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`
      )
      await tx
        .delete(loginAttempts)
        .where(
          and(
            eq(loginAttempts.email, email),
            lte(loginAttempts.createdAt, since)
          )
        )
      const held = await tx
        .select({ createdAt: loginAttempts.createdAt })
        .from(loginAttempts)
        .where(
          and(
            eq(loginAttempts.email, email),
            gt(loginAttempts.createdAt, since)
          )
        )
        .orderBy(asc(loginAttempts.createdAt))
      const failures = held.map((row) => row.createdAt)
      if (!mayAttemptSignIn(failures)) return { refused: failures }
      const [row] = await tx
        .insert(loginAttempts)
        .values({ email, createdAt: now })
        .returning({ id: loginAttempts.id })
      if (!row) throw new Error("Insert into login_attempts returned no row")
      return { reserved: row.id }
    })
  }

  /** A sign-in that succeeded was no failure: its held row goes. */
  async releaseLoginAttempt(id: string): Promise<void> {
    await this.db.delete(loginAttempts).where(eq(loginAttempts.id, id))
  }

  /**
   * `PATCH /auth/me` (scope 01): the name, the avatar and a new password hash,
   * whichever are given, in one transaction; with a new hash, every session
   * but `keepSessionId` — the one making the change — is revoked in it too.
   * Null when the account is gone.
   *
   * The `UPDATE` of the row comes first and holds it to the commit, so a
   * sign-in checked against the old hash either waits here and then finds
   * the hash changed (`holdCredential`), or has already committed its
   * session, which the revoke that follows then reads and ends.
   */
  async updateAccount(
    userId: string,
    patch: Partial<Pick<NewUserRow, "name" | "avatarUrl" | "passwordHash">>,
    keepSessionId: string
  ): Promise<UserRow | null> {
    return this.db.transaction(async (tx) => {
      const now = new Date()
      const [row] = await tx
        .update(users)
        .set({ ...patch, updatedAt: now })
        .where(and(eq(users.id, userId), isNull(users.deletedAt)))
        .returning()
      if (!row) return null
      if (patch.passwordHash !== undefined) {
        await tx
          .update(sessions)
          .set({ revokedAt: now })
          .where(
            and(
              eq(sessions.userId, userId),
              ne(sessions.id, keepSessionId),
              isNull(sessions.revokedAt)
            )
          )
      }
      return row
    })
  }

  /**
   * Runs `fn` in one root-pool transaction — the auth repository being the
   * root-pool exception architecture 02 names: account deletion, which spans
   * the User's own rows and a Member row in each of their Workspaces (the
   * Workspaces side sets `app.workspace_id` before each Workspace's writes),
   * and a sign-in's session, issued behind `holdCredential`.
   */
  async inAccountTransaction<T>(fn: (tx: TenantDb) => Promise<T>): Promise<T> {
    return this.db.transaction(fn)
  }

  /**
   * Holds the live account `FOR SHARE` for the rest of `tx`, but only while
   * its password hash is still `passwordHash` — the one a sign-in just
   * checked, off any lock. False once a password change (`updateAccount`), a
   * reset (`resetPasswordWithToken`) or a deletion (`lockLiveUser`) has
   * committed since: each locks the row before it writes the hash and
   * revokes sessions, so one in flight is waited for and then re-read, and
   * one that starts after this finds the session this transaction inserts
   * and revokes it with the rest (scope 01).
   */
  async holdCredential(
    userId: string,
    passwordHash: string,
    tx: Db
  ): Promise<boolean> {
    const [row] = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.id, userId),
          eq(users.passwordHash, passwordHash),
          isNull(users.deletedAt)
        )
      )
      .limit(1)
      .for("share")
    return row !== undefined
  }

  /** The live account, locked for the rest of `tx`; null once deleted. */
  async lockLiveUser(userId: string, tx: Db): Promise<UserRow | null> {
    const [row] = await tx
      .select()
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)))
      .limit(1)
      .for("update")
    return row ?? null
  }

  /**
   * Account deletion's scrub (scope 01): `deleted_at` set, the
   * address replaced by `tombstone`, the avatar and the password hash
   * cleared, every session revoked, and every linked identity and the
   * account's saved preferences deleted. The row and its `name` stay, so
   * every signature still resolves.
   */
  async scrubUser(userId: string, tombstone: string, tx: Db): Promise<void> {
    const now = new Date()
    await tx
      .update(users)
      .set({
        email: tombstone,
        avatarUrl: null,
        passwordHash: null,
        deletedAt: now,
        updatedAt: now,
      })
      .where(eq(users.id, userId))
    await tx
      .update(sessions)
      .set({ revokedAt: now })
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
    await tx.delete(userIdentities).where(eq(userIdentities.userId, userId))
    // A theme, a time zone and the last Workspace opened describe a person
    // and serve no one once the account is gone.
    await tx.delete(userPreferences).where(eq(userPreferences.userId, userId))
  }

  /** The User's stored preferences, or null when they have never set one. */
  async findPreferences(userId: string): Promise<UserPreferencesRow | null> {
    const [row] = await this.db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, userId))
      .limit(1)
    return row ?? null
  }

  /**
   * Writes the given preferences, creating the row on first write (scope 08:
   * one optional row per User). Returns the whole row. `db` is the caller's
   * transaction when the write belongs to one — accepting an invitation
   * (`PREFERENCES_WRITER`).
   */
  async upsertPreferences(
    userId: string,
    patch: Omit<NewUserPreferencesRow, "userId" | "createdAt" | "updatedAt">,
    db: Db = this.db
  ): Promise<UserPreferencesRow> {
    const now = new Date()
    const [row] = await db
      .insert(userPreferences)
      .values({ ...patch, userId })
      .onConflictDoUpdate({
        target: userPreferences.userId,
        set: { ...patch, updatedAt: now },
      })
      .returning()
    if (!row) throw new Error("Upsert into user_preferences returned no row")
    return row
  }

  /**
   * Bounded housekeeping, for the worker's scheduled `prune-auth-records`
   * job (`MaintenanceProcessor`): at most `batchSize` rows of each table —
   * sessions, auth tokens and OAuth states at or past their expiry, sign-in
   * failures that have left the lockout window — and how many went in all.
   *
   * A row goes only when it has expired by **both** clocks: `now`, the
   * caller's, and the database's own `now()`, which is the one a session, a
   * token and an OAuth state are refused by. A worker whose clock runs ahead
   * therefore deletes nothing the database still calls live. Every selected
   * row is rechecked by that predicate as it is deleted, so a session renewed
   * in between stays.
   */
  async pruneExpired(now: Date, batchSize: number): Promise<number> {
    const expiredBy = sql`least(${now.toISOString()}::timestamptz, now())`
    const before = loginWindowStart(now)
    const windowSeconds = (now.getTime() - before.getTime()) / 1000
    const leftWindowBy = sql`least(${before.toISOString()}::timestamptz, now() - make_interval(secs => ${windowSeconds}::double precision))`
    const sessionExpired = sql`${sessions.expiresAt} <= ${expiredBy}`
    const tokenExpired = sql`${authTokens.expiresAt} <= ${expiredBy}`
    const stateExpired = sql`${oauthStates.expiresAt} <= ${expiredBy}`
    const attemptLeftWindow = sql`${loginAttempts.createdAt} <= ${leftWindowBy}`
    const expiredSessions = this.db
      .select({ id: sessions.id })
      .from(sessions)
      .where(sessionExpired)
      .limit(batchSize)
    const expiredTokens = this.db
      .select({ id: authTokens.id })
      .from(authTokens)
      .where(tokenExpired)
      .limit(batchSize)
    const expiredStates = this.db
      .select({ id: oauthStates.id })
      .from(oauthStates)
      .where(stateExpired)
      .limit(batchSize)
    const oldAttempts = this.db
      .select({ id: loginAttempts.id })
      .from(loginAttempts)
      .where(attemptLeftWindow)
      .limit(batchSize)
    const removed = await Promise.all([
      this.db
        .delete(sessions)
        .where(and(inArray(sessions.id, expiredSessions), sessionExpired))
        .returning({ id: sessions.id }),
      this.db
        .delete(authTokens)
        .where(and(inArray(authTokens.id, expiredTokens), tokenExpired))
        .returning({ id: authTokens.id }),
      this.db
        .delete(oauthStates)
        .where(and(inArray(oauthStates.id, expiredStates), stateExpired))
        .returning({ id: oauthStates.id }),
      this.db
        .delete(loginAttempts)
        .where(and(inArray(loginAttempts.id, oldAttempts), attemptLeftWindow))
        .returning({ id: loginAttempts.id }),
    ])
    return removed.reduce((total, rows) => total + rows.length, 0)
  }

  async insertAuthToken(
    values: NewAuthTokenRow,
    db: Db = this.db
  ): Promise<AuthTokenRow> {
    const [row] = await db.insert(authTokens).values(values).returning()
    if (!row) throw new Error("Insert into auth_tokens returned no row")
    return row
  }

  /** Unconsumed, unexpired and owned by a live account; expiry is compared in SQL. */
  async findLiveAuthToken(
    tokenHash: string,
    kind: EmailedTokenKind
  ): Promise<AuthTokenRow | null> {
    const [row] = await this.db
      .select()
      .from(authTokens)
      .where(liveToken(tokenHash, kind))
      .limit(1)
    return row ?? null
  }

  /**
   * Consumes a `verify_email` token and marks its account verified, in one
   * transaction. Returns null when the token is unknown, used, expired or its
   * account deleted. A later token on an account that is already verified
   * keeps the first verification time and comes back without the account:
   * the write is guarded on `email_verified_at is null`, so of two links
   * spent at once the second waits on the row, finds it verified and writes
   * nothing, and only one of them is ever the first.
   */
  async verifyEmailWithToken(
    tokenHash: string
  ): Promise<EmailVerification | null> {
    return this.db.transaction(async (tx) => {
      const userId = await consumeToken(tx, tokenHash, "verify_email")
      if (!userId) return null
      const [verified] = await tx
        .update(users)
        .set({ emailVerifiedAt: sql`now()`, updatedAt: new Date() })
        .where(
          and(
            eq(users.id, userId),
            isNull(users.emailVerifiedAt),
            isNull(users.deletedAt)
          )
        )
        .returning()
      return { userId, firstVerified: verified ?? null }
    })
  }

  /**
   * Consumes a `password_reset` token, sets the new password hash, revokes
   * every session the account holds and retires its other open reset
   * tokens, in one transaction. Returns the user id, or null when the token
   * is unknown, used, expired or its account deleted.
   *
   * The account row is locked before any token is spent, so two resets of
   * one account with two different links queue behind each other rather
   * than deadlock; the second then finds its link retired.
   */
  async resetPasswordWithToken(
    tokenHash: string,
    passwordHash: string
  ): Promise<string | null> {
    return this.db.transaction(async (tx) => {
      const [owner] = await tx
        .select({ userId: authTokens.userId })
        .from(authTokens)
        .where(liveToken(tokenHash, "password_reset"))
        .limit(1)
      if (!owner) return null
      await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, owner.userId))
        .for("update")
      const userId = await consumeToken(tx, tokenHash, "password_reset")
      if (!userId) return null
      const now = new Date()
      await tx
        .update(users)
        .set({ passwordHash, updatedAt: now })
        .where(eq(users.id, userId))
      await tx
        .update(sessions)
        .set({ revokedAt: now })
        .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
      await tx
        .update(authTokens)
        .set({ consumedAt: now })
        .where(
          and(
            eq(authTokens.userId, userId),
            eq(authTokens.kind, "password_reset"),
            isNull(authTokens.consumedAt)
          )
        )
      return userId
    })
  }
}

function liveToken(tokenHash: string, kind: EmailedTokenKind) {
  return and(
    eq(authTokens.tokenHash, tokenHash),
    eq(authTokens.kind, kind),
    isNull(authTokens.consumedAt),
    sql`${authTokens.expiresAt} > now()`,
    sql`exists (select 1 from ${users} where ${users.id} = ${authTokens.userId} and ${users.deletedAt} is null)`
  )
}

/**
 * The single-use rule: one guarded `UPDATE` both checks the token is live and
 * spends it, so two concurrent requests with the same link cannot both pass.
 */
async function consumeToken(
  db: Db,
  tokenHash: string,
  kind: EmailedTokenKind
): Promise<string | null> {
  const [row] = await db
    .update(authTokens)
    .set({ consumedAt: new Date() })
    .where(liveToken(tokenHash, kind))
    .returning({ userId: authTokens.userId })
  return row?.userId ?? null
}

/** A session that still signs its User in: not revoked, not expired. */
function liveSessionOf(userId: string) {
  return and(
    eq(sessions.userId, userId),
    isNull(sessions.revokedAt),
    sql`${sessions.expiresAt} > now()`
  )
}
