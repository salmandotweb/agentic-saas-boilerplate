import type { Invitation, Member } from "@acme/shared/schemas"

/**
 * Seats as scope 06 counts them — Members plus open invitations — from the
 * two lists the page already holds. The limit it is shown against is the
 * envelope's `limits.seats`; the web compares no plan and enforces nothing
 * (scope 06, "Plan in the session envelope"): the API refuses the seat past
 * the limit with `403 plan_limit_reached`, and the dialog shows that.
 */
export function seatsUsed(
  members: readonly Member[],
  invitations: readonly Invitation[]
): number {
  return (
    members.length +
    invitations.filter((invitation) => invitation.state === "pending").length
  )
}

/**
 * The invitations the table lists: a pending one, which holds a seat, and an
 * expired one, which can be resent (on the same row). An accepted
 * one is a Member and a revoked one is over, so neither is listed.
 */
export function openInvitations(
  invitations: readonly Invitation[]
): Invitation[] {
  return invitations.filter(
    (invitation) =>
      invitation.state === "pending" || invitation.state === "expired"
  )
}

/** "3 of 3 seats used", or null where the plan's seats are unlimited. */
export function seatCounter(used: number, limit: number | null): string | null {
  if (limit === null) return null
  return `${used} of ${limit} ${limit === 1 ? "seat" : "seats"} used`
}
