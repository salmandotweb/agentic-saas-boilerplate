import { MEMBER_ROLE, type MemberRole } from "@acme/shared/constants/enums"

/**
 * What each `member_role` may do, in plain words — the gist of the role table
 * that `ROLE_PERMISSIONS` in the API enforces (architecture 02). Shown
 * wherever a role is offered or explained: the invitation landing, the invite
 * dialog, the role picker's list, Settings → General. Each line stands on its
 * own (it is often shown without the others), and roles are cumulative, so
 * the two above `member` say they include the one below. Each keeps to two
 * lines of the role picker and of the auth card at 390px. It describes the
 * API's rule; it never decides anything.
 */
export const ROLE_SUMMARY: Readonly<Record<MemberRole, string>> = {
  viewer: "Can view the workspace and its projects.",
  member: "Can create and edit projects.",
  admin: "Everything a member can, plus people, tokens and the audit log.",
  owner: "Everything an admin can, plus billing and deleting the workspace.",
}

/**
 * The least role each control is offered to — the floors `ROLE_PERMISSIONS`
 * and `@Roles()` enforce in the API. A control below its floor is left out,
 * or disabled with the reason; the API refuses the request either way, so
 * this decides what a screen offers, never what is allowed.
 */
export const ROLE_FLOOR = {
  /** Rename the Workspace and change its slug (`workspace:update`). */
  editWorkspace: "admin",
  /** Delete the Workspace (`workspace:delete`). */
  deleteWorkspace: "owner",
  /** Hand the Workspace to another Member (`workspace:transfer`). */
  transferWorkspace: "owner",
  /** Change the plan and manage the subscription (`workspace:billing`). */
  manageBilling: "owner",
  /** Invite, re-role and remove Members; resend and revoke invitations. */
  manageMembers: "admin",
  /** Create a Project and edit its fields (`project:write`). */
  editProjects: "member",
  /** Archive, restore and delete a Project (`project:manage`). */
  manageProjects: "admin",
  /** Read the audit log (`audit:read`). */
  readAuditLog: "admin",
  /** Create and revoke service tokens (`service_token:manage`). */
  manageServiceTokens: "admin",
  /** Ask the AI for a generation. */
  generateWithAi: "member",
  /** Send a chat message; rename or delete a conversation (`conversation:write`). */
  chatWithAi: "member",
} as const satisfies Record<string, MemberRole>

export type RoleAction = keyof typeof ROLE_FLOOR

/** True when `role` is at or above the floor of `action`. */
export function roleAllows(role: MemberRole, action: RoleAction): boolean {
  // `MEMBER_ROLE` runs from `owner` down to `viewer`, so a smaller index is
  // the higher role.
  return MEMBER_ROLE.indexOf(role) <= MEMBER_ROLE.indexOf(ROLE_FLOOR[action])
}

/** A role as a sentence names its holder: "an admin", "the owner". */
const HOLDER: Readonly<Record<MemberRole, string>> = {
  owner: "the owner",
  admin: "an admin",
  member: "a member",
  viewer: "a viewer",
}

/**
 * Who may take `action`, as a sentence says it — "an admin or the owner" —
 * from its floor up. A control a role cannot use names the role that can
 * (the onboarding card's steps; a `403` names who can grant it) rather than
 * disappearing without a word. `sentenceStart` capitalises it for the start
 * of a sentence.
 */
export function whoMay(
  action: RoleAction,
  { sentenceStart = false }: { sentenceStart?: boolean } = {}
): string {
  const floor = MEMBER_ROLE.indexOf(ROLE_FLOOR[action])
  const holders = MEMBER_ROLE.slice(0, floor + 1)
    .reverse()
    .map((role) => HOLDER[role])
  const phrase =
    holders.length > 1
      ? `${holders.slice(0, -1).join(", ")} or ${holders.at(-1)}`
      : (holders[0] ?? HOLDER.owner)
  return sentenceStart
    ? `${phrase.charAt(0).toUpperCase()}${phrase.slice(1)}`
    : phrase
}
