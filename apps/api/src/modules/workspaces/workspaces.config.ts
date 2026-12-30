/**
 * Config, not env: these are product decisions, identical in every
 * deployment of this code.
 */
export const workspacesConfig = {
  /** How long an invitation link stays usable. */
  invitationTtlDays: 7,
  /** Bytes of entropy in an invitation token before encoding. */
  invitationSecretBytes: 32,
  /** Live invitations a single workspace may hold at once. */
  maxOpenInvitations: 100,
  /** Workspaces one account may own before we ask what they are doing. */
  maxWorkspacesPerOwner: 10,
  /** Email template used for the invitation. */
  invitationTemplate: "workspace-invitation",
} as const
