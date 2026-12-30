import type { MemberRole } from "./enums.js"

/**
 * States read back out of the columns that decide them, never stored.
 *
 * What the tables store is timestamps — `projects.archived_at`, an
 * invitation's `accepted_at` / `revoked_at` / `expires_at` — so a state is
 * something you derive rather than something anybody writes. Deriving it in
 * one place means the API and the web cannot disagree about what "archived"
 * or "expired" means, and there is no status column to drift out of step with
 * the timestamp that decides it.
 */

/** True for a timestamp column that has been set, whatever shape it arrives in. */
function isSet(value: Date | string | null | undefined): boolean {
  return value !== null && value !== undefined && value !== ""
}

function toTime(value: Date | string): number {
  return value instanceof Date ? value.getTime() : Date.parse(value)
}

/** A Project is live, or archived out of the way: `archived_at` decides. */
export const PROJECT_STATE = ["active", "archived"] as const
export type ProjectState = (typeof PROJECT_STATE)[number]

/** Derived from `projects.archived_at`; there is no `projects.state` column. */
export function projectState(project: {
  archivedAt: Date | string | null | undefined
}): ProjectState {
  return isSet(project.archivedAt) ? "archived" : "active"
}

/** An invitation is consumed once, revoked, or it expires. */
export const INVITATION_STATE = [
  "pending",
  "accepted",
  "revoked",
  "expired",
] as const
export type InvitationState = (typeof INVITATION_STATE)[number]

/** The three timestamps an `invitations` row carries. */
export interface InvitationTimestamps {
  acceptedAt: Date | string | null | undefined
  revokedAt: Date | string | null | undefined
  expiresAt: Date | string
}

/**
 * Derives the state of an invitation from its timestamps, in the one order
 * that is not wrong: revoked → accepted → expired → pending.
 *
 * Revoked and accepted both beat expired, because each is a decision and
 * expiry is only the clock: an invitation revoked at 09:00 is still revoked
 * once it lapses, and one accepted at 09:00 does not become "expired" at
 * 17:00 — it was already spent, and reporting it as expired would suggest
 * re-sending it to somebody who is already a member. Checking expiry first,
 * the tempting order because `expires_at` is the only non-null column of the
 * three, gets both of those backwards.
 *
 * Revoked before accepted only keeps the derivation total. The API never
 * lets a row carry both timestamps: revoking an accepted invitation is `409`
 * (the Member is removed instead), and accepting is guarded on
 * `revoked_at is null`.
 *
 * `now` is a parameter so the caller decides what "now" is; the boundary is
 * inclusive, so an invitation is expired at exactly `expires_at`.
 */
export function invitationState(
  invitation: InvitationTimestamps,
  now: Date = new Date()
): InvitationState {
  if (isSet(invitation.revokedAt)) return "revoked"
  if (isSet(invitation.acceptedAt)) return "accepted"
  if (toTime(invitation.expiresAt) <= now.getTime()) return "expired"
  return "pending"
}

/** What `defaultWorkspaceName()` adds after the owner's first name. */
const WORKSPACE_NAME_SUFFIX = "'s workspace"

/** A Workspace name is one line of at most 120 characters (`nameSchema`). */
const MAX_WORKSPACE_NAME_LENGTH = 120

/**
 * The name sign-up gives the new User's Workspace: `"<first name>'s
 * workspace"`. It is also what the onboarding card compares with to decide
 * whether "name your workspace" is done, so the API and the web derive it
 * from the one function. A very long first name is cut so the whole stays a
 * valid name.
 */
export function defaultWorkspaceName(ownerName: string): string {
  const firstName = ownerName.trim().split(/\s+/)[0] ?? ""
  const room = MAX_WORKSPACE_NAME_LENGTH - WORKSPACE_NAME_SUFFIX.length
  // Whole code points while they fit, so an emoji is kept or dropped whole,
  // never halved, and the name stays within 120 UTF-16 units.
  let kept = ""
  for (const char of firstName) {
    if (kept.length + char.length > room) break
    kept += char
  }
  return `${kept}${WORKSPACE_NAME_SUFFIX}`
}

/**
 * The onboarding card's steps on `/dashboard` (scope 08), in the order it
 * lists them. Each is derived from rows the step already changes, so a
 * rename, an invitation and a first Project each tick one and a reload reads
 * the same answer back.
 */
export const ONBOARDING_STEP = [
  "name_workspace",
  "invite_teammate",
  "create_project",
] as const
export type OnboardingStep = (typeof ONBOARDING_STEP)[number]

/** What the card reads: the envelope, the Members, the invitations and the Projects. */
export interface OnboardingInput {
  /** The Workspace's name as it is now. */
  workspaceName: string
  /**
   * The name of the Workspace's `owner`, from whom sign-up made the default
   * name; null when the Members read did not include them.
   */
  ownerName: string | null
  /** How many Members the Workspace has. */
  members: number
  /**
   * Its invitations pending now, each holding a seat. A caller below `admin`
   * may not read invitations and passes 0.
   */
  openInvitations: number
  /** How many Projects the Workspace has, archived ones included. */
  projects: number
  /** `user_preferences.onboarding_dismissed_at`: the card's "Dismiss". */
  dismissedAt: Date | string | null | undefined
}

/** What `onboardingProgress()` reads from the Members and invitations lists. */
export type OnboardingFacts = Pick<
  OnboardingInput,
  "ownerName" | "members" | "openInvitations"
>

/**
 * `onboardingProgress()`'s inputs from the two lists the card reads: the
 * Members, whose `owner` gives the default name and who each count, and the
 * invitations, of which the pending ones count. `null` is a caller below
 * `admin`, who may not read invitations.
 */
export function onboardingFacts(
  members: readonly { role: MemberRole; name: string }[],
  invitations: readonly { state: InvitationState }[] | null
): OnboardingFacts {
  return {
    ownerName: members.find((member) => member.role === "owner")?.name ?? null,
    members: members.length,
    openInvitations: (invitations ?? []).filter(
      (invitation) => invitation.state === "pending"
    ).length,
  }
}

export interface OnboardingProgress {
  /** Each step, done or not. */
  steps: Readonly<Record<OnboardingStep, boolean>>
  /** How many steps are done. */
  done: number
  /** Every step holds. */
  complete: boolean
  /** The card is gone: every step holds, or the User dismissed it. */
  hidden: boolean
}

/**
 * Onboarding progress, derived and never stored. The name counts as chosen
 * once it is anything but `defaultWorkspaceName(ownerName)` — compared
 * exactly, so "Ada's Workspace" is a choice — and with no owner to compare
 * against there is no default to still be using.
 */
export function onboardingProgress(input: OnboardingInput): OnboardingProgress {
  const steps: Record<OnboardingStep, boolean> = {
    name_workspace:
      input.ownerName === null ||
      input.workspaceName !== defaultWorkspaceName(input.ownerName),
    invite_teammate: input.members + input.openInvitations > 1,
    create_project: input.projects > 0,
  }
  const done = ONBOARDING_STEP.filter((step) => steps[step]).length
  const complete = done === ONBOARDING_STEP.length
  return {
    steps,
    done,
    complete,
    hidden: complete || isSet(input.dismissedAt),
  }
}
