import { z } from "zod"

import { INVITATION_STATE } from "../constants/derived-state.js"
import { MEMBER_ROLE } from "../constants/enums.js"
import { ID_PREFIXES } from "../types/ids.js"
import {
  emailSchema,
  idSchema,
  nameSchema,
  slugSchema,
  timestampSchema,
  urlSchema,
} from "./common.js"

/**
 * A person in a Workspace, with the role that decides what they may do there.
 *
 * `GET /workspaces/:workspaceId/members`. A Member has no id of its own: the
 * `members` row is keyed by `(workspace_id, user_id)`, and
 * `/workspaces/:workspaceId/members/:userId` addresses it by its User.
 * `created_at` is when they joined, which the UI labels "Joined".
 */
export const memberSchema = z.strictObject({
  workspace_id: idSchema(ID_PREFIXES.workspace),
  user_id: idSchema(ID_PREFIXES.user),
  email: emailSchema,
  name: nameSchema,
  avatar_url: urlSchema.nullable(),
  role: z.enum(MEMBER_ROLE),
  created_at: timestampSchema,
})
export type Member = z.infer<typeof memberSchema>

/**
 * Roles that can be granted by invitation. `owner` is excluded: ownership is
 * transferred from an existing owner, never handed out with an email.
 */
export const grantableRoleSchema = z.enum(["admin", "member", "viewer"])
export type GrantableRole = z.infer<typeof grantableRoleSchema>

export const inviteMemberSchema = z.strictObject({
  email: emailSchema,
  role: grantableRoleSchema,
})
export type InviteMember = z.infer<typeof inviteMemberSchema>

export const updateMemberSchema = z.strictObject({
  role: grantableRoleSchema,
})
export type UpdateMember = z.infer<typeof updateMemberSchema>

/**
 * `POST /workspaces/:workspaceId/members`, the invitation list, and `/resend`:
 * one `invitations` row, never its token, which only the emailed link holds.
 */
export const invitationSchema = z.strictObject({
  id: idSchema(ID_PREFIXES.invitation),
  workspace_id: idSchema(ID_PREFIXES.workspace),
  email: emailSchema,
  role: grantableRoleSchema,
  /**
   * Derived by `invitationState()` from `accepted_at`, `revoked_at` and
   * `expires_at`; the `invitations` table stores those three and no state.
   */
  state: z.enum(INVITATION_STATE),
  /**
   * The inviting User (`invitations.invited_by → users`), never a Member
   * id; null once that account is gone.
   */
  invited_by: idSchema(ID_PREFIXES.user).nullable(),
  expires_at: timestampSchema,
  accepted_at: timestampSchema.nullable(),
  revoked_at: timestampSchema.nullable(),
  created_at: timestampSchema,
})
export type Invitation = z.infer<typeof invitationSchema>

/**
 * `GET /invitations/:token` — public; what the `/invite/:token` landing shows
 * before anyone signs in. A revoked, expired or accepted
 * invitation is still described, with its derived `state`, so the page can
 * say which; an unknown token, or one a resend replaced, is `404`. The
 * invited address is masked (`s•••@example.com`): enough for its owner to
 * recognise, and nothing more for whoever else the link reached.
 */
export const invitationPreviewSchema = z.strictObject({
  workspace_name: nameSchema,
  workspace_slug: slugSchema,
  /** Null once the inviting account is gone (`invitations.invited_by`). */
  invited_by_name: nameSchema.nullable(),
  masked_email: z.string().min(1).max(254),
  role: grantableRoleSchema,
  state: z.enum(INVITATION_STATE),
  expires_at: timestampSchema,
})
export type InvitationPreview = z.infer<typeof invitationPreviewSchema>

/**
 * `POST /invitations/:token/accept` — the Workspace the caller now belongs
 * to and the role they hold there.
 */
export const acceptedInvitationSchema = z.strictObject({
  workspace_id: idSchema(ID_PREFIXES.workspace),
  workspace_name: nameSchema,
  workspace_slug: slugSchema,
  role: z.enum(MEMBER_ROLE),
})
export type AcceptedInvitation = z.infer<typeof acceptedInvitationSchema>
