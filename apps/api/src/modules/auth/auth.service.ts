import {
  ConflictException,
  Injectable,
  Logger,
  UnauthorizedException,
} from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { defaultWorkspaceName } from "@acme/shared/constants/derived-state"
import {
  PLAN,
  type Plan,
  THEME,
  type Theme,
} from "@acme/shared/constants/enums"
import {
  type Feature,
  PLAN_FEATURES,
  PLAN_LIMITS,
  type PlanLimits,
} from "@acme/shared/constants/plans"
import type { CookieOptions } from "express"

import {
  CursorCodec,
  type PageRequest,
  type Paged,
} from "../../common/http/cursor.js"
import { Problems } from "../../common/problems/problem.exception.js"
import type { Env } from "../../config/env.js"
import type { Db } from "../../database/database.types.js"
import type { MemberRole } from "../../database/schema/enums.js"
import type {
  SessionRow,
  UserPreferencesRow,
  UserRow,
} from "../../database/schema/index.js"
import type { TemplateName } from "../mail/core/templates.js"
import { MailService } from "../mail/mail.service.js"
import type { AccountMailRequest } from "../mail/send-mail.job.js"
import { WorkspacesService } from "../workspaces/workspaces.service.js"
import { authConfig } from "./auth.config.js"
import { AuthRepository } from "./auth.repository.js"
import { ownsWorkspacesDetail, tombstoneEmail } from "./core/account.js"
import { type EmailedTokenKind, issueAuthToken } from "./core/auth-token.js"
import {
  type CookieSettings,
  cookieOptions,
  cookieSettingsFor,
} from "./core/cookies.js"
import { lockoutDetail, lockoutRetryAfter } from "./core/login-lockout.js"
import {
  checkPassword,
  hashPassword,
  PASSWORD_PROBLEM_MESSAGE,
  verifyPassword,
} from "./core/password.js"
import {
  generateSessionSecret,
  hashSecret,
  isExpired,
  nextExpiry,
  shouldRenew,
  shouldTouch,
} from "./core/session-token.js"

/** What a dead link reads as, whether it was never issued, used or expired. */
const DEAD_LINK = "This link has expired or was already used."

/** The mail that carries each kind of emailed token. */
const TOKEN_MAIL = {
  verify_email: "verify-email",
  password_reset: "password-reset",
} as const satisfies Record<EmailedTokenKind, TemplateName>

export interface AuthenticatedUser {
  id: string
  email: string
  name: string
  avatarUrl: string | null
  emailVerifiedAt: Date | null
  createdAt: Date
}

export interface ClientMeta {
  ip: string | null
  userAgent: string | null
}

/** One live session of the account, as `GET /auth/sessions` lists it. */
export interface AccountSession {
  id: string
  /** The session behind the request that asked. */
  current: boolean
  ip: string | null
  userAgent: string | null
  lastSeenAt: Date
  createdAt: Date
  expiresAt: Date
}

/** `PATCH /auth/me`, in the service's names. */
export interface AccountPatch {
  name?: string
  avatarUrl?: string | null
  password?: string
  currentPassword?: string
}

/** What a live cookie resolves to: whose it is, and until when. */
export interface AuthenticatedSession {
  user: AuthenticatedUser
  sessionId: string
  /** After this request's slide, if it renewed the window. */
  expiresAt: Date
}

/** `user_preferences`, or its defaults when the User has never set one. */
export interface Preferences {
  theme: Theme
  timezone: string | null
  sidebarCollapsed: boolean
  lastWorkspaceId: string | null
  onboardingDismissedAt: Date | null
}

/** One Workspace in the session envelope. */
export interface SessionWorkspace {
  id: string
  name: string
  slug: string
  role: MemberRole
  plan: Plan
  limits: PlanLimits
  features: readonly Feature[]
}

/** `GET /auth/me`: everything the shell needs in one call. */
export interface SessionEnvelope {
  user: AuthenticatedUser
  preferences: Preferences
  workspaces: SessionWorkspace[]
}

const DEFAULT_PREFERENCES: Preferences = {
  theme: "system",
  timezone: null,
  sidebarCollapsed: false,
  lastWorkspaceId: null,
  onboardingDismissedAt: null,
}

function toPreferences(row: UserPreferencesRow | null): Preferences {
  if (!row) return DEFAULT_PREFERENCES
  return {
    theme: isTheme(row.theme) ? row.theme : DEFAULT_PREFERENCES.theme,
    timezone: row.timezone,
    sidebarCollapsed: row.sidebarCollapsed,
    lastWorkspaceId: row.lastWorkspaceId,
    onboardingDismissedAt: row.onboardingDismissedAt,
  }
}

function isTheme(value: string): value is Theme {
  return (THEME as readonly string[]).includes(value)
}

function isPlan(value: string): value is Plan {
  return (PLAN as readonly string[]).includes(value)
}

export interface IssuedSession {
  /** Goes straight into `Set-Cookie`; never persisted. */
  secret: string
  sessionId: string
  expiresAt: Date
  user: AuthenticatedUser
}

function toAccountSession(
  row: SessionRow,
  currentSessionId: string
): AccountSession {
  return {
    id: row.id,
    current: row.id === currentSessionId,
    ip: row.ip,
    userAgent: row.userAgent,
    lastSeenAt: row.lastSeenAt,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
  }
}

/** Why a password change was refused: the current password did not match. */
const WRONG_CURRENT_PASSWORD = "That is not your current password."

/** The mail that carries a token of `kind`, keyed by the token's row. */
function tokenMail(
  row: UserRow,
  kind: EmailedTokenKind,
  token: { id: string; secret: string }
): AccountMailRequest {
  const template = TOKEN_MAIL[kind]
  return {
    to: row.email,
    template,
    props: {
      name: row.name,
      token: token.secret,
      // The mail says how long its link works, from the lifetime the token
      // was stored with.
      expiresInHours: authConfig.tokenTtlHours[kind],
    },
    key: `${template}/${token.id}`,
  }
}

function toUser(row: UserRow): AuthenticatedUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    avatarUrl: row.avatarUrl,
    emailVerifiedAt: row.emailVerifiedAt,
    createdAt: row.createdAt,
  }
}

/**
 * Email and password sessions (scope 01).
 *
 * Register, sign in, sign out, verify the address, reset the password, and
 * resolve a cookie back to a user. The access guard calls `authenticate()`
 * on every request, so that path does one indexed lookup and writes at most
 * once per `sessionTouchIntervalMinutes`.
 *
 * Sign-up's `verify-email` is queued through `afterTenantCommit` once its
 * transaction commits, like every tenant enqueue. The resent verification,
 * the reset mail and the welcome after a first verification have no tenant
 * scope: each is enqueued after the root-pool write it follows has resolved
 * — the one that created its token, or the verification — never inside a
 * transaction, through `MailService.sendAccountMail`: the one exemption
 * from the `afterTenantCommit` rule that architecture 06 names.
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name)
  private readonly cookieSettings: CookieSettings

  constructor(
    private readonly repository: AuthRepository,
    private readonly mail: MailService,
    private readonly workspaces: WorkspacesService,
    private readonly cursors: CursorCodec,
    config: ConfigService<Env, true>
  ) {
    this.cookieSettings = cookieSettingsFor(
      config.get("API_URL", { infer: true }),
      config.get("SESSION_COOKIE_DOMAIN", { infer: true })
    )
  }

  get cookieName(): string {
    return authConfig.cookieName
  }

  /** Attributes for the `Set-Cookie` that issues a session. */
  sessionCookie(expiresAt: Date): CookieOptions {
    const seconds = Math.max(
      0,
      Math.floor((expiresAt.getTime() - Date.now()) / 1000)
    )
    return cookieOptions(this.cookieSettings, seconds)
  }

  /** Attributes for clearing it. Must match the ones that set it. */
  clearedCookie(): CookieOptions {
    return cookieOptions(this.cookieSettings)
  }

  async register(
    input: { email: string; password: string; name: string },
    meta: ClientMeta
  ): Promise<IssuedSession> {
    const email = input.email.trim().toLowerCase()
    const existing = await this.repository.findLiveUserByEmail(email)
    if (existing) {
      throw new ConflictException("An account already uses that email address.")
    }

    const name = input.name.trim()
    const passwordHash = await hashPassword(input.password)

    // One transaction: the User, their Workspace with them as `owner` and
    // its `member.joined`, the session and the verification token commit
    // together or not at all — a failure anywhere leaves no User.
    const { row, issued } = await this.workspaces.inNewWorkspace(
      async (tx, workspaceId) => {
        const row = await this.repository.insertUser(
          { email, name, passwordHash },
          tx
        )
        await this.workspaces.createHome({
          id: workspaceId,
          name: defaultWorkspaceName(name),
          ownerId: row.id,
        })
        const issued = await this.issue(row, meta, tx)
        const token = await this.storeToken(row, "verify_email", tx)
        // Queued once the sign-up commits, never inside it (architecture
        // 06): a rolled-back sign-up leaves no mail. Sign-up succeeds
        // unverified, so a mail that then fails to queue does
        // not undo the account — the scope logs it, and the shell's Resend
        // is the way back.
        this.mail.send(tokenMail(row, "verify_email", token))
        return { row, issued }
      }
    )
    this.logger.log({ user_id: row.id }, "Registered")
    return issued
  }

  /** OAuth creates the same home as password sign-up and shares session issuance. */
  async completeOAuth(
    identity: {
      provider: "github" | "google"
      providerUserId: string
      email: string
      name: string
      avatarUrl: string | null
    },
    linkUserId: string | null,
    meta: ClientMeta
  ): Promise<IssuedSession> {
    return this.workspaces.inNewWorkspace(async (tx, workspaceId) => {
      const matching = await this.repository.lockOAuthAccount(
        identity.email,
        `${identity.provider}:${identity.providerUserId}`,
        tx
      )
      const linked = await this.repository.findIdentity(
        identity.provider,
        identity.providerUserId,
        tx
      )
      if (linked && linkUserId && linked.userId !== linkUserId)
        throw Problems.conflict("This provider is linked to another account.")
      let user = linked
        ? await this.repository.lockLiveUser(linked.userId, tx)
        : linkUserId
          ? await this.repository.lockLiveUser(linkUserId, tx)
          : matching
      if ((linked || linkUserId) && !user)
        throw Problems.unauthenticated("Sign in again to link this account.")
      if (!linked && !linkUserId && matching && !matching.emailVerifiedAt)
        throw Problems.conflict(
          "Sign in with your password and link this provider from account security."
        )
      if (!user) {
        user = await this.repository.insertUser(
          {
            email: identity.email,
            name: identity.name,
            avatarUrl: identity.avatarUrl,
            emailVerifiedAt: new Date(),
          },
          tx
        )
        await this.workspaces.createHome({
          id: workspaceId,
          name: defaultWorkspaceName(user.name),
          ownerId: user.id,
        })
      }
      if (!linked)
        await this.repository.insertIdentity(
          {
            userId: user.id,
            provider: identity.provider,
            providerUserId: identity.providerUserId,
            email: identity.email,
          },
          tx
        )
      return this.issue(user, meta, tx)
    })
  }

  async identities(userId: string) {
    const user = await this.repository.findLiveUserById(userId)
    if (!user) throw Problems.unauthenticated()
    const identities = await this.repository.listIdentities(userId)
    return identities.map((row) => ({
      ...row,
      canUnlink: Boolean(user.passwordHash) || identities.length > 1,
    }))
  }

  async unlinkIdentity(userId: string, identityId: string) {
    await this.repository.inAccountTransaction(async (tx) => {
      const user = await this.repository.lockLiveUser(userId, tx)
      if (!user) throw Problems.unauthenticated()
      const identities = await this.repository.listIdentities(userId, tx)
      if (!identities.some((row) => row.id === identityId))
        throw Problems.notFound("Linked account not found.")
      if (!user.passwordHash && identities.length <= 1)
        throw Problems.conflict(
          "Add another sign-in method before removing this account."
        )
      await this.repository.removeIdentity(userId, identityId, tx)
    })
  }

  /** Issues a fresh `verify_email` token and queues one `verify-email`. */
  async resendVerification(userId: string): Promise<void> {
    const row = await this.repository.findLiveUserById(userId)
    if (!row) throw Problems.unauthenticated("Sign in to continue.")
    // Nothing to confirm; answering the same way keeps the route idempotent.
    if (row.emailVerifiedAt) return
    await this.sendTokenMail(row, "verify_email")
  }

  /**
   * Spends a `verify_email` token and sets `email_verified_at`. The link
   * that verifies the address first also queues its one `welcome`; a later
   * link, which leaves the verification as it was, queues nothing. An
   * account OAuth creates arrives verified, with no link to follow, and so
   * gets no welcome.
   */
  async verifyEmail(token: string): Promise<void> {
    const verification = await this.repository.verifyEmailWithToken(
      hashSecret(token)
    )
    if (!verification) throw Problems.notFound(DEAD_LINK)
    this.logger.log({ user_id: verification.userId }, "Email verified")
    if (verification.firstVerified) {
      await this.sendWelcome(verification.firstVerified)
    }
  }

  /**
   * Starts a reset. An unknown address is answered exactly as a known one
   * (scope 01), so the token and the mail are written off the request path:
   * awaiting them would make a known address measurably slower to answer.
   */
  async requestPasswordReset(email: string): Promise<void> {
    const row = await this.repository.findLiveUserByEmail(email)
    if (!row) return
    void this.sendTokenMail(row, "password_reset").catch((err: unknown) =>
      this.logger.error(
        { user_id: row.id, err },
        "Could not queue the password reset mail"
      )
    )
  }

  /**
   * Completes a reset: sets the password, spends the token, revokes every
   * session the account held and signs this browser in afresh (scope 01).
   * The token is checked before the password is hashed, so a dead link costs
   * one indexed read rather than an Argon2id run.
   */
  async confirmPasswordReset(
    input: { token: string; password: string },
    meta: ClientMeta
  ): Promise<IssuedSession> {
    const tokenHash = hashSecret(input.token)
    const token = await this.repository.findLiveAuthToken(
      tokenHash,
      "password_reset"
    )
    const row = token
      ? await this.repository.findLiveUserById(token.userId)
      : null
    if (!row) throw Problems.notFound(DEAD_LINK)

    const problem = checkPassword(input.password, row.email)
    if (problem) {
      const message = PASSWORD_PROBLEM_MESSAGE[problem]
      throw Problems.validation(
        [{ path: "password", message, code: problem }],
        message
      )
    }

    const passwordHash = await hashPassword(input.password)
    const userId = await this.repository.resetPasswordWithToken(
      tokenHash,
      passwordHash
    )
    // Another request spent the same link between the read and the write.
    if (!userId) throw Problems.notFound(DEAD_LINK)
    this.logger.log({ user_id: userId }, "Password reset")
    return this.issue(row, meta)
  }

  /**
   * One failure message for a missing account and a wrong password alike:
   * the route must not answer "does this address have an account?".
   *
   * The lockout comes first (scope 01): an address with
   * `loginAttempts.limit` failures in the window is `429 rate_limited`
   * whatever the password, before any account is looked up — so an address
   * with no account locks out exactly as one with an account does. Each
   * check holds a `login_attempts` row, which stays as the failure unless
   * the password is right.
   *
   * The Argon2id check runs on a read that holds nothing, so the session is
   * issued in a transaction that first holds the account `FOR SHARE` while
   * its hash is still the one checked (`holdCredential`). A password change,
   * a reset or a deletion that commits in between leaves this sign-in with
   * no session (`401`, as a wrong password), and one that commits after it
   * finds the new session and revokes it — a sign-in with the old password
   * never outlives the change (scope 01).
   */
  async login(
    input: { email: string; password: string },
    meta: ClientMeta
  ): Promise<IssuedSession> {
    const email = input.email.trim().toLowerCase()
    const attempt = await this.holdPasswordCheck(email)
    const row = await this.repository.findLiveUserByEmail(email)
    const digest = row?.passwordHash ?? null

    const ok = digest !== null && (await verifyPassword(digest, input.password))
    if (!row || digest === null || !ok) {
      throw new UnauthorizedException("Email or password is incorrect.")
    }
    const issued = await this.repository.inAccountTransaction(async (tx) =>
      (await this.repository.holdCredential(row.id, digest, tx))
        ? this.issue(row, meta, tx)
        : null
    )
    if (!issued) {
      throw new UnauthorizedException("Email or password is incorrect.")
    }
    await this.repository.releaseLoginAttempt(attempt)
    return issued
  }

  /**
   * Holds one password check for `email` in the lockout window, or refuses
   * with `429 rate_limited` and `Retry-After` once the address has no room.
   * Returns the held row, which the caller drops when the password is right.
   */
  private async holdPasswordCheck(email: string): Promise<string> {
    const now = new Date()
    const reservation = await this.repository.reserveLoginAttempt(email, now)
    if ("reserved" in reservation) return reservation.reserved
    const retryAfter = lockoutRetryAfter(reservation.refused, now)
    throw Problems.rateLimited(retryAfter, lockoutDetail(retryAfter))
  }

  /**
   * Resolves a cookie secret to a live user, sliding the window as it goes:
   * `last_seen_at` at most every `sessionTouchIntervalMinutes`, and
   * `expires_at` pushed out once the session is older than
   * `sessionRenewAfterDays` (architecture 02 § Sessions).
   */
  async authenticate(secret: string): Promise<AuthenticatedSession | null> {
    const session = await this.repository.findLiveSessionByHash(
      hashSecret(secret)
    )
    if (!session) return null

    const now = new Date()
    if (isExpired(session.expiresAt, now)) return null

    const user = await this.repository.findLiveUserById(session.userId)
    if (!user) return null

    let expiresAt = session.expiresAt
    if (shouldTouch(session.lastSeenAt, now)) {
      const renewed = shouldRenew(session.expiresAt, now)
        ? nextExpiry(now)
        : undefined
      await this.repository.touchSession(session.id, {
        lastSeenAt: now,
        ...(renewed ? { expiresAt: renewed } : {}),
      })
      expiresAt = renewed ?? expiresAt
    }

    return { user: toUser(user), sessionId: session.id, expiresAt }
  }

  /**
   * Sign-out takes the cookie secret rather than a session id: the caller
   * always has the cookie, and revoking by hash means a stolen cookie is
   * killed by the same call that signs the owner out.
   */
  async logout(secret: string): Promise<void> {
    await this.repository.revokeSessionByHash(hashSecret(secret))
  }

  /**
   * "Sign out everywhere" (`DELETE /auth/sessions`): every live session of
   * the account ends within this request, the caller's own included.
   */
  async logoutEverywhere(userId: string): Promise<void> {
    await this.repository.revokeAllSessionsFor(userId)
    this.logger.log({ user_id: userId }, "Signed out everywhere")
  }

  /**
   * `GET /auth/sessions`: the account's live sessions, newest first, the one
   * making the request marked `current` (scope 01).
   */
  async listSessions(
    userId: string,
    currentSessionId: string,
    page: PageRequest
  ): Promise<Paged<AccountSession>> {
    const { rows, nextCursor } = await this.cursors.read(
      ["sessions", userId],
      page,
      (keyset) => this.repository.listLiveSessions(userId, keyset),
      (row) => [row.cursorAt, row.id]
    )
    return {
      items: rows.map((row) => toAccountSession(row, currentSessionId)),
      nextCursor,
    }
  }

  /**
   * `DELETE /auth/sessions/:sessionId`: ends one of the account's own live
   * sessions — the others keep working. `404` for an id that is not one of
   * them, whoever's it is. Returns whether it was the caller's own, whose
   * cookie then has to go too.
   */
  async revokeSession(
    userId: string,
    currentSessionId: string,
    sessionId: string
  ): Promise<{ current: boolean }> {
    const revoked = await this.repository.revokeSessionOf(userId, sessionId)
    if (!revoked) throw Problems.notFound("No session with that id.")
    return { current: sessionId === currentSessionId }
  }

  /**
   * `PATCH /auth/me` (scope 01): the name and the avatar, and a new password
   * only with the right current one. Everything is checked before anything
   * is written, so a refused password leaves the name as it was too. A wrong
   * current password counts as a failed sign-in for the address, so a stolen
   * session cannot guess its way to the password faster than the sign-in
   * page can. A password change ends every other session.
   */
  async updateAccount(
    userId: string,
    currentSessionId: string,
    patch: AccountPatch
  ): Promise<AuthenticatedUser> {
    const row = await this.repository.findLiveUserById(userId)
    if (!row) throw Problems.unauthenticated("Sign in to continue.")

    let passwordHash: string | undefined
    if (patch.password !== undefined) {
      const attempt = await this.holdPasswordCheck(row.email)
      const ok =
        row.passwordHash !== null &&
        (await verifyPassword(row.passwordHash, patch.currentPassword ?? ""))
      if (!ok) {
        throw Problems.validation(
          [
            {
              path: "current_password",
              message: WRONG_CURRENT_PASSWORD,
              code: "incorrect",
            },
          ],
          WRONG_CURRENT_PASSWORD
        )
      }
      await this.repository.releaseLoginAttempt(attempt)
      const problem = checkPassword(patch.password, row.email)
      if (problem) {
        const message = PASSWORD_PROBLEM_MESSAGE[problem]
        throw Problems.validation(
          [{ path: "password", message, code: problem }],
          message
        )
      }
      passwordHash = await hashPassword(patch.password)
    }

    const updated = await this.repository.updateAccount(
      userId,
      {
        ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
        ...(patch.avatarUrl !== undefined
          ? { avatarUrl: patch.avatarUrl }
          : {}),
        ...(passwordHash !== undefined ? { passwordHash } : {}),
      },
      currentSessionId
    )
    if (!updated) throw Problems.unauthenticated("Sign in to continue.")
    if (passwordHash !== undefined) {
      this.logger.log({ user_id: userId }, "Password changed")
    }
    return toUser(updated)
  }

  /**
   * `DELETE /auth/me` (scope 01), in one transaction: refused
   * with `409` while the account owns a Workspace — transfer or delete it
   * first — else every Member row removed with its `member.removed`, and the
   * row kept but scrubbed: `deleted_at` set, the address tombstoned, the
   * avatar and the password hash cleared, every session revoked, and every
   * linked identity and the saved preferences deleted. The `name` stays, so
   * every audit event the person wrote and every invitation they sent still
   * resolves to it. The address may then sign up again, as a new account.
   */
  async deleteAccount(userId: string): Promise<void> {
    const left = await this.repository.inAccountTransaction(async (tx) => {
      const row = await this.repository.lockLiveUser(userId, tx)
      if (!row) throw Problems.unauthenticated("Sign in to continue.")
      const owned = await this.workspaces.ownedWorkspaces(userId, tx)
      if (owned.length > 0) {
        throw Problems.conflict(ownsWorkspacesDetail(owned))
      }
      const memberships = await this.workspaces.leaveEveryWorkspace(userId, tx)
      await this.repository.scrubUser(userId, tombstoneEmail(userId), tx)
      return memberships
    })
    this.logger.log({ user_id: userId, memberships: left }, "Account deleted")
  }

  /**
   * The session envelope: the User, their preferences, and every
   * Workspace they belong to with their role, plan, limits and features.
   * Limits and features are the plan's constants, computed here so the web
   * never reimplements plan logic.
   */
  async session(userId: string): Promise<SessionEnvelope | null> {
    const row = await this.repository.findLiveUserById(userId)
    if (!row) return null
    const [preferences, memberships] = await Promise.all([
      this.repository.findPreferences(userId),
      this.workspaces.listMemberships(userId),
    ])
    return {
      user: toUser(row),
      preferences: toPreferences(preferences),
      workspaces: memberships.map(({ workspace, role }) => {
        const plan = this.planOf(workspace.id, workspace.plan)
        return {
          id: workspace.id,
          name: workspace.name,
          slug: workspace.slug,
          role,
          plan,
          limits: PLAN_LIMITS[plan],
          features: PLAN_FEATURES[plan],
        }
      }),
    }
  }

  /** `PATCH /auth/me/preferences`: writes the given subset, returns the whole. */
  async updatePreferences(
    userId: string,
    patch: Partial<Preferences>
  ): Promise<Preferences> {
    const row = await this.repository.upsertPreferences(userId, patch)
    return toPreferences(row)
  }

  /**
   * `workspaces.plan` is `text` until billing makes it a type (architecture
   * 11). A value outside `PLAN` is a data fault: it is logged, and the
   * Workspace is shown Free's limits — the lowest, so a fault can never
   * grant more.
   */
  private planOf(workspaceId: string, value: string): Plan {
    if (isPlan(value)) return value
    this.logger.error(
      { workspace_id: workspaceId, plan: value },
      "Workspace has an unknown plan; showing Free's limits"
    )
    return "free"
  }

  /**
   * Stores a fresh token of `kind` on the root pool, then — that write
   * resolved — queues the one mail that carries it: the auth module's
   * exemption from `afterTenantCommit` (architecture 06 § Invariants).
   */
  private async sendTokenMail(
    row: UserRow,
    kind: EmailedTokenKind
  ): Promise<void> {
    const token = await this.storeToken(row, kind)
    await this.mail.sendAccountMail(tokenMail(row, kind, token))
  }

  /**
   * Queues the `welcome` for an address just verified for the first time,
   * once that root-pool write has resolved — the same exemption from
   * `afterTenantCommit` — keyed by the account, so it is sent once. The
   * verification has committed whatever happens here: a mail that fails to
   * queue is logged, not turned into a failed request whose link is spent.
   */
  private async sendWelcome(row: UserRow): Promise<void> {
    try {
      await this.mail.sendAccountMail({
        to: row.email,
        template: "welcome",
        props: { name: row.name },
        key: `welcome/${row.id}`,
      })
    } catch (err: unknown) {
      this.logger.error(
        { user_id: row.id, err },
        "Could not queue the welcome mail"
      )
    }
  }

  private async storeToken(
    row: UserRow,
    kind: EmailedTokenKind,
    db?: Db
  ): Promise<{ id: string; secret: string }> {
    const token = issueAuthToken(kind, new Date())
    const stored = await this.repository.insertAuthToken(
      {
        userId: row.id,
        kind,
        tokenHash: token.hash,
        expiresAt: token.expiresAt,
      },
      db
    )
    return { id: stored.id, secret: token.secret }
  }

  /**
   * A new session, and the account's oldest past `maxSessionsPerUser`
   * evicted, so the twenty-first sign-in ends the first (architecture 02).
   */
  private async issue(
    row: UserRow,
    meta: ClientMeta,
    db?: Db
  ): Promise<IssuedSession> {
    const { secret, hash } = generateSessionSecret()
    const session = await this.repository.insertSession(
      {
        userId: row.id,
        secretHash: hash,
        expiresAt: nextExpiry(new Date()),
        ip: meta.ip,
        userAgent: meta.userAgent,
      },
      db
    )
    await this.repository.evictSessionsBeyond(
      row.id,
      authConfig.maxSessionsPerUser,
      db
    )
    return {
      secret,
      sessionId: session.id,
      expiresAt: session.expiresAt,
      user: toUser(row),
    }
  }
}
