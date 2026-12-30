import { ApiProperty } from "@nestjs/swagger"
import {
  PLAN,
  type Plan,
  THEME,
  type Theme,
} from "@acme/shared/constants/enums"
import {
  FEATURES,
  type Feature,
  type PlanLimits,
} from "@acme/shared/constants/plans"
import type { UpdateUser, UpdateUserPreferences } from "@acme/shared/schemas"
import { ID_PREFIXES, idToUuid } from "@acme/shared/types/ids"

import { wireId, wireIdOrNull } from "../../../common/http/wire-id.js"
import { MEMBER_ROLE, type MemberRole } from "../../../database/schema/enums.js"
import type {
  AccountPatch,
  AccountSession,
  AuthenticatedUser,
  IssuedSession,
  Preferences,
  SessionEnvelope,
} from "../auth.service.js"

/**
 * Wire shapes for `/auth`. JSON keys are snake_case and ids are prefixed
 * (`usr_`, `ws_`, `proj_`); the TypeScript properties match the wire exactly,
 * so a DTO never needs a rename map. Bodies are `registerSchema`,
 * `loginSchema`, the verify and reset schemas and
 * `updateUserPreferencesSchema` and `updateUserSchema` from
 * `@acme/shared/schemas`, bound by `ZodBodyPipe`; the responses are
 * `authSessionSchema`, `sessionEnvelopeSchema`, `userPreferencesSchema`,
 * `userSchema` and `accountSessionSchema` there.
 */

export class UserDto {
  @ApiProperty({ example: "usr_01j9xk3m4np6q7r8s9t0v1w2x3" })
  id!: string

  @ApiProperty({ example: "amelia@acme.dev" })
  email!: string

  @ApiProperty({ example: "Amelia Fox" })
  name!: string

  @ApiProperty({ nullable: true, type: String, example: null })
  avatar_url!: string | null

  @ApiProperty({ format: "date-time", nullable: true, type: String })
  email_verified_at!: string | null

  @ApiProperty({ format: "date-time" })
  created_at!: string
}

export class SessionDto {
  @ApiProperty({ type: UserDto })
  user!: UserDto

  @ApiProperty({
    format: "date-time",
    description:
      "When the cookie stops being accepted. The window slides while the session is used.",
  })
  expires_at!: string
}

/** What sign-up, sign-in and a confirmed reset return beside the cookie. */
export function toSessionDto(issued: IssuedSession): SessionDto {
  return {
    user: toUserDto(issued.user),
    expires_at: issued.expiresAt.toISOString(),
  }
}

export function toUserDto(user: AuthenticatedUser): UserDto {
  return {
    id: wireId(ID_PREFIXES.user, user.id),
    email: user.email,
    name: user.name,
    avatar_url: user.avatarUrl,
    email_verified_at: user.emailVerifiedAt?.toISOString() ?? null,
    created_at: user.createdAt.toISOString(),
  }
}

export class UserPreferencesDto {
  @ApiProperty({ enum: THEME, example: "system" })
  theme!: Theme

  @ApiProperty({
    nullable: true,
    type: String,
    example: "Europe/Berlin",
    description: "An IANA zone name; null means the browser's own.",
  })
  timezone!: string | null

  @ApiProperty({ example: false })
  sidebar_collapsed!: boolean

  @ApiProperty({
    nullable: true,
    type: String,
    example: "ws_01j9xk3m4np6q7r8s9t0v1w2x3",
  })
  last_workspace_id!: string | null

  @ApiProperty({ nullable: true, type: String, format: "date-time" })
  onboarding_dismissed_at!: string | null
}

export class SessionWorkspaceDto {
  @ApiProperty({ example: "ws_01j9xk3m4np6q7r8s9t0v1w2x3" })
  id!: string

  @ApiProperty({ example: "Ada's workspace" })
  name!: string

  @ApiProperty({ example: "adas-workspace" })
  slug!: string

  @ApiProperty({ enum: MEMBER_ROLE, description: "The caller's role here." })
  role!: MemberRole

  @ApiProperty({ enum: PLAN })
  plan!: Plan

  @ApiProperty({
    type: Object,
    description:
      "`PLAN_LIMITS[plan]`, keys as the constant has them; null is unlimited.",
  })
  limits!: PlanLimits

  @ApiProperty({ enum: FEATURES, isArray: true })
  features!: Feature[]
}

export class SessionEnvelopeDto {
  @ApiProperty({ type: UserDto })
  user!: UserDto

  @ApiProperty({ type: UserPreferencesDto })
  preferences!: UserPreferencesDto

  @ApiProperty({ type: SessionWorkspaceDto, isArray: true })
  workspaces!: SessionWorkspaceDto[]
}

export function toPreferencesDto(preferences: Preferences): UserPreferencesDto {
  return {
    theme: preferences.theme,
    timezone: preferences.timezone,
    sidebar_collapsed: preferences.sidebarCollapsed,
    last_workspace_id: wireIdOrNull(
      ID_PREFIXES.workspace,
      preferences.lastWorkspaceId
    ),
    onboarding_dismissed_at:
      preferences.onboardingDismissedAt?.toISOString() ?? null,
  }
}

export function toSessionEnvelopeDto(
  session: SessionEnvelope
): SessionEnvelopeDto {
  return {
    user: toUserDto(session.user),
    preferences: toPreferencesDto(session.preferences),
    workspaces: session.workspaces.map((workspace) => ({
      ...workspace,
      id: wireId(ID_PREFIXES.workspace, workspace.id),
      features: [...workspace.features],
    })),
  }
}

/** The `PATCH /auth/me/preferences` body, as the service's field names. */
export function fromPreferencesPatch(
  body: UpdateUserPreferences
): Partial<Preferences> {
  const patch: Partial<Preferences> = {}
  if (body.theme !== undefined) patch.theme = body.theme
  if (body.timezone !== undefined) patch.timezone = body.timezone
  if (body.sidebar_collapsed !== undefined) {
    patch.sidebarCollapsed = body.sidebar_collapsed
  }
  if (body.last_workspace_id !== undefined) {
    patch.lastWorkspaceId =
      body.last_workspace_id === null
        ? null
        : idToUuid(body.last_workspace_id, ID_PREFIXES.workspace)
  }
  if (body.onboarding_dismissed_at !== undefined) {
    patch.onboardingDismissedAt =
      body.onboarding_dismissed_at === null
        ? null
        : new Date(body.onboarding_dismissed_at)
  }
  return patch
}

export class AccountSessionDto {
  @ApiProperty({ example: "sess_01j9xk3m4np6q7r8s9t0v1w2x3" })
  id!: string

  @ApiProperty({
    description: "True for the session behind this request's cookie.",
  })
  current!: boolean

  @ApiProperty({ nullable: true, type: String, example: "203.0.113.7" })
  ip!: string | null

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      "As the browser sent it at sign-in; the web reads it into a device and browser.",
  })
  user_agent!: string | null

  @ApiProperty({ format: "date-time" })
  last_seen_at!: string

  @ApiProperty({ format: "date-time" })
  created_at!: string

  @ApiProperty({
    format: "date-time",
    description: "Slides forward while the session is used.",
  })
  expires_at!: string
}

/** One row of `GET /auth/sessions`, with its `sess_` id. */
export function toAccountSessionDto(
  session: AccountSession
): AccountSessionDto {
  return {
    id: wireId(ID_PREFIXES.session, session.id),
    current: session.current,
    ip: session.ip,
    user_agent: session.userAgent,
    last_seen_at: session.lastSeenAt.toISOString(),
    created_at: session.createdAt.toISOString(),
    expires_at: session.expiresAt.toISOString(),
  }
}

/** The `PATCH /auth/me` body, as the service's field names. */
export function fromUserPatch(body: UpdateUser): AccountPatch {
  const patch: AccountPatch = {}
  if (body.name !== undefined) patch.name = body.name
  if (body.avatar_url !== undefined) patch.avatarUrl = body.avatar_url
  if (body.password !== undefined) patch.password = body.password
  if (body.current_password !== undefined) {
    patch.currentPassword = body.current_password
  }
  return patch
}
