import { fixtureDatabase } from "./setup/fixture-database.js"
import { randomUUID } from "node:crypto"

import { type INestApplication, UnauthorizedException } from "@nestjs/common"
import { Test } from "@nestjs/testing"
import { newUuid } from "@acme/shared/types/ids"
import { and, eq, isNull, sql } from "drizzle-orm"

import { CoreModule } from "../src/core.module.js"
import type { Database, TenantDb } from "../src/database/database.types.js"
import { sessions, users } from "../src/database/schema/index.js"
import { AuthModule } from "../src/modules/auth/auth.module.js"
import { AuthService } from "../src/modules/auth/auth.service.js"
import { hashPassword } from "../src/modules/auth/core/password.js"
import { waitingBehind } from "./builders.js"

/**
 * A sign-in never outlives the credential it was checked against (scope 01,
 * "changing the password … ends every other session"; "every session
 * revoked" on deletion). `AuthService.login` runs Argon2id off any lock, so
 * a password change or a deletion can commit between the check and the
 * session insert; the insert then finds the account's hash changed or the
 * account gone, and no session is left behind.
 *
 * Each case holds the account row as the change holds it (`FOR UPDATE`),
 * starts a sign-in with the old password, waits until it queues on the
 * row, then commits the change. One module against the same database, no
 * HTTP (architecture 08). Run with `pnpm --filter api test:e2e`.
 */

const OLD_PASSWORD = "an old and trusted passphrase"
const META = { ip: null, userAgent: null }

let app: INestApplication
let db: Database
let auth: AuthService
let newHash: string

beforeAll(async () => {
  const fixture = await Test.createTestingModule({
    imports: [CoreModule, AuthModule],
  }).compile()
  app = fixture.createNestApplication({ logger: false })
  await app.init()
  db = fixtureDatabase()
  auth = app.get(AuthService)
  newHash = await hashPassword("a brand new passphrase")
})

afterAll(async () => {
  await app?.close()
})

async function anAccount(): Promise<{ userId: string; email: string }> {
  const userId = newUuid()
  const email = `ada-${randomUUID()}@example.com`
  await db.insert(users).values({
    id: userId,
    email,
    name: "Ada Lovelace",
    passwordHash: await hashPassword(OLD_PASSWORD),
  })
  return { userId, email }
}

function liveSessionsOf(userId: string) {
  return db
    .select()
    .from(sessions)
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
}

/**
 * Signs in with the old password while `change` runs in a transaction that
 * holds the account row, and commits `change` only once the sign-in waits
 * on that row. Resolves to what the sign-in came to.
 */
async function signInDuring(
  email: string,
  userId: string,
  change: (tx: TenantDb) => Promise<void>
): Promise<unknown> {
  let signedIn: Promise<unknown> = Promise.resolve()
  await db.transaction(async (tx) => {
    await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, userId))
      .for("update")
    const { rows } = await tx.execute<{ pid: number }>(
      sql`select pg_backend_pid() as pid`
    )
    signedIn = auth.login({ email, password: OLD_PASSWORD }, META).then(
      () => "signed in",
      (error: unknown) => error
    )
    await waitingBehind(db, rows[0]!.pid, 1)
    await change(tx)
  })
  return signedIn
}

describe("AuthService.login, overlapping a change to the account", () => {
  it("leaves no session for a sign-in checked against the password a change replaced", async () => {
    const { userId, email } = await anAccount()

    const signedIn = await signInDuring(email, userId, async (tx) => {
      // What PATCH /auth/me commits: the new hash, every other session ended.
      await tx
        .update(users)
        .set({ passwordHash: newHash })
        .where(eq(users.id, userId))
      await tx
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
    })

    expect(signedIn).toBeInstanceOf(UnauthorizedException)
    expect(await liveSessionsOf(userId)).toHaveLength(0)
  })

  it("leaves no session for a sign-in to an account deleted while it was checked", async () => {
    const { userId, email } = await anAccount()

    const signedIn = await signInDuring(email, userId, async (tx) => {
      // What DELETE /auth/me commits to the row: scrubbed, every session ended.
      const now = new Date()
      await tx
        .update(users)
        .set({
          email: `deleted-${userId}@deleted.invalid`,
          passwordHash: null,
          deletedAt: now,
        })
        .where(eq(users.id, userId))
      await tx
        .update(sessions)
        .set({ revokedAt: now })
        .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
    })

    expect(signedIn).toBeInstanceOf(UnauthorizedException)
    expect(await liveSessionsOf(userId)).toHaveLength(0)
  })

  it("issues the session once a change that leaves the password commits", async () => {
    const { userId, email } = await anAccount()

    const signedIn = await signInDuring(email, userId, async (tx) => {
      await tx
        .update(users)
        .set({ name: "Augusta Ada King" })
        .where(eq(users.id, userId))
    })

    expect(signedIn).toBe("signed in")
    expect(await liveSessionsOf(userId)).toHaveLength(1)
  })
})
