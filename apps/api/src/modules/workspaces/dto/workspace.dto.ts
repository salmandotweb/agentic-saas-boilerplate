import { ApiProperty } from "@nestjs/swagger"
import {
  INVITATION_STATE,
  type InvitationState,
} from "@acme/shared/constants/derived-state"
import type { TransferWorkspace } from "@acme/shared/schemas"
import { ID_PREFIXES, idToUuid } from "@acme/shared/types/ids"

import { wireId, wireIdOrNull } from "../../../common/http/wire-id.js"
import { MEMBER_ROLE, type MemberRole } from "../../../database/schema/enums.js"
import type {
  AcceptedInvitation,
  Invitation,
  InvitationPreview,
  Member,
  Workspace,
} from "../workspaces.service.js"

/**
 * The wire shapes of `/workspaces`, its Members and invitations, and the
 * public `/invitations/:token` routes. Bodies are `createWorkspaceSchema`,
 * `updateWorkspaceSchema`, `transferWorkspaceSchema`, `inviteMemberSchema`
 * and `updateMemberSchema`, bound by `ZodBodyPipe`. The responses are `workspaceSchema`,
 * `memberSchema`, `invitationSchema`, `invitationPreviewSchema` and
 * `acceptedInvitationSchema` in `@acme/shared/schemas`.
 */

export class WorkspaceDto {
  @ApiProperty({ example: "ws_01j9xk3m4np6q7r8s9t0v1w2x3" })
  id!: string

  @ApiProperty({ example: "Northwind Product" })
  name!: string

  @ApiProperty({ example: "northwind" })
  slug!: string

  @ApiProperty({ example: "free" })
  plan!: string

  @ApiProperty({ example: "usr_01j9xk3m4np6q7r8s9t0v1w2x3" })
  owner_id!: string

  @ApiProperty({ format: "date-time" })
  created_at!: string

  @ApiProperty({ format: "date-time" })
  updated_at!: string
}

/**
 * A Member has no id of its own: it is the pair
 * `(workspace_id, user_id)`, addressed by `…/members/:userId`.
 */
export class MemberDto {
  @ApiProperty({ example: "ws_01j9xk3m4np6q7r8s9t0v1w2x3" })
  workspace_id!: string

  @ApiProperty({ example: "usr_01j9xk3m4np6q7r8s9t0v1w2x3" })
  user_id!: string

  @ApiProperty({ enum: MEMBER_ROLE, example: "member" })
  role!: MemberRole

  @ApiProperty({ example: "Sam Okoro" })
  name!: string

  @ApiProperty({ example: "sam@northwind.example" })
  email!: string

  @ApiProperty({ nullable: true, type: String })
  avatar_url!: string | null

  @ApiProperty({ format: "date-time", description: "When they joined." })
  created_at!: string
}

export class InvitationDto {
  @ApiProperty({ example: "inv_01j9xk3m4np6q7r8s9t0v1w2x3" })
  id!: string

  @ApiProperty({ example: "ws_01j9xk3m4np6q7r8s9t0v1w2x3" })
  workspace_id!: string

  @ApiProperty({ example: "sam@northwind.example" })
  email!: string

  @ApiProperty({ enum: MEMBER_ROLE })
  role!: MemberRole

  @ApiProperty({
    enum: INVITATION_STATE,
    description:
      "Derived by `invitationState()` from `accepted_at`, `revoked_at` and `expires_at`; revoked, then accepted, then expired, else pending.",
  })
  state!: InvitationState

  @ApiProperty({
    nullable: true,
    type: String,
    description: "The inviting user's id; null once that account is gone.",
  })
  invited_by!: string | null

  @ApiProperty({ format: "date-time" })
  expires_at!: string

  @ApiProperty({ format: "date-time", nullable: true, type: String })
  accepted_at!: string | null

  @ApiProperty({ format: "date-time", nullable: true, type: String })
  revoked_at!: string | null

  @ApiProperty({ format: "date-time" })
  created_at!: string
}

/**
 * `GET /invitations/:token` — the landing page's view of an invitation,
 * `InvitationPreview` in `@acme/shared/schemas`.
 */
export class InvitationPreviewDto {
  @ApiProperty({ example: "Ada's workspace" })
  workspace_name!: string

  @ApiProperty({ example: "adas-workspace" })
  workspace_slug!: string

  @ApiProperty({ nullable: true, type: String, example: "Ada Lovelace" })
  invited_by_name!: string | null

  @ApiProperty({
    example: "s•••@northwind.example",
    description:
      "The invited address, masked; the token holder may not own it.",
  })
  masked_email!: string

  @ApiProperty({
    enum: MEMBER_ROLE,
    example: "member",
    description: "Never `owner`: ownership is transferred, not invited.",
  })
  role!: MemberRole

  @ApiProperty({ enum: INVITATION_STATE })
  state!: InvitationState

  @ApiProperty({ format: "date-time" })
  expires_at!: string
}

/**
 * `POST /invitations/:token/accept` — the Workspace joined,
 * `AcceptedInvitation` in `@acme/shared/schemas`.
 */
export class AcceptedInvitationDto {
  @ApiProperty({ example: "ws_01j9xk3m4np6q7r8s9t0v1w2x3" })
  workspace_id!: string

  @ApiProperty({ example: "Ada's workspace" })
  workspace_name!: string

  @ApiProperty({ example: "adas-workspace" })
  workspace_slug!: string

  @ApiProperty({ enum: MEMBER_ROLE, example: "member" })
  role!: MemberRole
}

export function toWorkspaceDto(workspace: Workspace): WorkspaceDto {
  return {
    id: wireId(ID_PREFIXES.workspace, workspace.id),
    name: workspace.name,
    slug: workspace.slug,
    plan: workspace.plan,
    owner_id: wireId(ID_PREFIXES.user, workspace.ownerId),
    created_at: workspace.createdAt.toISOString(),
    updated_at: workspace.updatedAt.toISOString(),
  }
}

/** The `/transfer` body's new owner, as the UUID `members.user_id` stores. */
export function fromTransferWorkspace(body: TransferWorkspace): string {
  return idToUuid(body.user_id, ID_PREFIXES.user)
}

export function toMemberDto(member: Member): MemberDto {
  return {
    workspace_id: wireId(ID_PREFIXES.workspace, member.workspaceId),
    user_id: wireId(ID_PREFIXES.user, member.userId),
    role: member.role,
    name: member.name,
    email: member.email,
    avatar_url: member.avatarUrl,
    created_at: member.createdAt.toISOString(),
  }
}

export function toInvitationDto(invitation: Invitation): InvitationDto {
  return {
    id: wireId(ID_PREFIXES.invitation, invitation.id),
    workspace_id: wireId(ID_PREFIXES.workspace, invitation.workspaceId),
    email: invitation.email,
    role: invitation.role,
    state: invitation.state,
    invited_by: wireIdOrNull(ID_PREFIXES.user, invitation.invitedBy),
    expires_at: invitation.expiresAt.toISOString(),
    accepted_at: invitation.acceptedAt?.toISOString() ?? null,
    revoked_at: invitation.revokedAt?.toISOString() ?? null,
    created_at: invitation.createdAt.toISOString(),
  }
}

export function toInvitationPreviewDto(
  preview: InvitationPreview
): InvitationPreviewDto {
  return {
    workspace_name: preview.workspaceName,
    workspace_slug: preview.workspaceSlug,
    invited_by_name: preview.invitedByName,
    masked_email: preview.maskedEmail,
    role: preview.role,
    state: preview.state,
    expires_at: preview.expiresAt.toISOString(),
  }
}

export function toAcceptedInvitationDto(
  accepted: AcceptedInvitation
): AcceptedInvitationDto {
  return {
    workspace_id: wireId(ID_PREFIXES.workspace, accepted.workspaceId),
    workspace_name: accepted.workspaceName,
    workspace_slug: accepted.workspaceSlug,
    role: accepted.role,
  }
}
