import type { MemberRole } from "../../../database/schema/enums.js"

/**
 * Who can do what in a Workspace (architecture 02), as pure data.
 *
 * `@Roles()` on a route is the coarse floor; a service re-checks the specific
 * permission with `can(role, permission)` from this table. The web's
 * `lib/roles.ts` mirrors the floors to decide what a screen offers, so the
 * button a Member can see and the route they can call agree — and the API
 * refuses the request either way.
 */

export type Permission =
  | "workspace:read"
  | "workspace:update"
  | "workspace:delete"
  | "workspace:transfer"
  | "workspace:billing"
  | "member:invite"
  | "member:remove"
  | "member:set_role"
  | "project:read"
  | "project:write"
  | "project:manage"
  | "audit:read"
  | "service_token:manage"
  | "ai:generate"
  | "conversation:read"
  | "conversation:write"

const VIEWER: Permission[] = [
  "workspace:read",
  "project:read",
  "conversation:read",
]

// Asking a model for a generation spends the plan's monthly allowance, so it
// sits with the rest of the work, at `member`; reading them is `workspace:read`.
const MEMBER: Permission[] = [
  ...VIEWER,
  "project:write",
  "ai:generate",
  "conversation:write",
]

const ADMIN: Permission[] = [
  ...MEMBER,
  // Archive, restore and delete a Project: `project:write` creates and edits
  // at `member`, and the lifecycle is one level up.
  "project:manage",
  "workspace:update",
  "member:invite",
  "member:remove",
  "member:set_role",
  "audit:read",
  "service_token:manage",
]

// The Workspace's own fate and its money: deleting it, handing it to another
// Member, who becomes its one `owner`, and its subscription.
const OWNER: Permission[] = [
  ...ADMIN,
  "workspace:delete",
  "workspace:transfer",
  "workspace:billing",
]

export const ROLE_PERMISSIONS: Record<MemberRole, readonly Permission[]> = {
  viewer: VIEWER,
  member: MEMBER,
  admin: ADMIN,
  owner: OWNER,
}

export function can(role: MemberRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission)
}

/** Ranked so comparisons read as "at least". */
const RANK: Record<MemberRole, number> = {
  viewer: 0,
  member: 1,
  admin: 2,
  owner: 3,
}

export function atLeast(role: MemberRole, minimum: MemberRole): boolean {
  return RANK[role] >= RANK[minimum]
}

/** A role as its holders are called: "admins", and the one owner. */
const HOLDERS: Record<MemberRole, string> = {
  viewer: "viewers",
  member: "members",
  admin: "admins",
  owner: "the owner",
}

/** A role as one caller holds it: "a viewer", "an admin". */
const HOLDER: Record<MemberRole, string> = {
  viewer: "a viewer",
  member: "a member",
  admin: "an admin",
  owner: "the owner",
}

/**
 * What a `403` below a route's `@Roles()` floor says, in a reader's words:
 * who can do this, lowest role first, then what the caller is — "Only admins
 * and the owner can do this. You're a viewer." The web shows the sentence as
 * it is (scope 08: a 403 names the role required), so it names roles the way
 * the product's screens do and never the word "floor" or a role as a
 * setting.
 */
export function roleRefusal(floor: MemberRole, role: MemberRole): string {
  const holders = (Object.keys(RANK) as MemberRole[])
    .filter((candidate) => atLeast(candidate, floor))
    .sort((a, b) => RANK[a] - RANK[b])
    .map((candidate) => HOLDERS[candidate])
  const who =
    holders.length > 1
      ? `${holders.slice(0, -1).join(", ")} and ${holders.at(-1)}`
      : holders[0]
  return `Only ${who} can do this. You're ${HOLDER[role]}.`
}

/**
 * A member may never grant a role above their own, and only the owner can
 * make another owner — which is a transfer, handled separately, not a
 * role change.
 */
export function canAssignRole(
  actorRole: MemberRole,
  targetRole: MemberRole
): boolean {
  if (!can(actorRole, "member:set_role")) return false
  if (targetRole === "owner") return false
  return RANK[actorRole] >= RANK[targetRole]
}

/** The role a brand new workspace's creator gets. */
export const FOUNDING_ROLE: MemberRole = "owner"

/** What an invitation defaults to when the inviter does not choose. */
export const DEFAULT_INVITE_ROLE: MemberRole = "member"
