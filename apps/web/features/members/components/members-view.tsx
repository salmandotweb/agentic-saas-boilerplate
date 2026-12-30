"use client"

import { ConceptLink } from "@/components/concept-link"

import type { GrantableRole, Invitation, Member } from "@acme/shared/schemas"
import type { PlanLimitReached } from "@acme/shared/types/problem"
import { Avatar, AvatarFallback, AvatarImage } from "@acme/ui/components/avatar"
import { Badge } from "@acme/ui/components/badge"
import { Button, buttonVariants } from "@acme/ui/components/button"
import { EmptyState } from "@acme/ui/components/empty-state"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@acme/ui/components/table"
import { UserPlusIcon, UsersIcon } from "lucide-react"
import Link from "next/link"
import { type RefObject, useEffect, useRef } from "react"

import { DangerConfirm } from "@/components/danger-zone"
import { humanizeState } from "@/components/formatters"
import { PlanLimitNotice } from "@/components/plan-limit-notice"
import { SettingsSection } from "@/components/settings-section"
import { Timestamp } from "@/components/timestamp"
import { whoMay } from "@/lib/roles"
import { SETTINGS_ROUTES } from "@/lib/routes"
import { initials } from "@/lib/utils"

import { openInvitations, seatCounter, seatsUsed } from "../seats"
import { RoleSelect } from "./role-select"

/** Every write the page offers, and where each one stands. */
export type MembersActions = {
  /** The `user_id` or invitation id whose action is running. */
  busyId: string | null
  /** A row's last refusal, by `user_id` or invitation id. */
  errors: Readonly<Record<string, string>>
  /**
   * An invitation's resend refused for seats (`403 plan_limit_reached`: an
   * expired one takes a seat again), by invitation id, shown as the limit.
   */
  planLimits: Readonly<Record<string, PlanLimitReached>>
  /** Invitation ids whose resend went out, to say so on the row. */
  resent: ReadonlySet<string>
  onInvite: () => void
  onChangeRole: (member: Member, role: GrantableRole) => void
  /** Resolves once removed; rejects with `removeFailure` set. */
  onRemove: (member: Member) => Promise<unknown>
  removing: boolean
  removeFailure: string | null
  onRemoveClosed: () => void
  onResend: (invitation: Invitation) => void
  /** Resolves once revoked; rejects with `revokeFailure` set. */
  onRevoke: (invitation: Invitation) => Promise<unknown>
  revoking: boolean
  revokeFailure: string | null
  onRevokeClosed: () => void
  /** Leaves the Workspace; resolves once left, rejects with `leaveFailure`. */
  onLeave: () => Promise<unknown>
  leaving: boolean
  leaveFailure: string | null
  onLeaveClosed: () => void
}

/**
 * What leaving does, said at the caller's own row's confirmation (scope 02):
 * access ends at once, and only a new invitation brings them back. The
 * dialog's title names the workspace.
 */
export const LEAVE_CONSEQUENCE =
  "You lose access right away and need a new invitation to return."

/**
 * What a revoke does, as its row's confirmation says it: a pending link
 * stops working and its seat is free again; an expired one can no longer be
 * resent. Either way the address can be invited afresh
 * (`DELETE …/invitations/:invitationId`, scope 02).
 */
export function revokeConsequence(invitation: Invitation): string {
  return invitation.state === "expired"
    ? `It can no longer be resent, but you can invite ${invitation.email} again.`
    : `The link to ${invitation.email} stops working and its seat is freed.`
}

/**
 * Settings → Members (scope 02): the Members with their role and when they
 * joined, and — for `admin` and above — the open invitations with resend
 * and revoke, which confirms first and states its consequence, as removal
 * does (scope 02). Above the table, the seat counter and "Invite people";
 * below `admin`, who may not invite, the line saying who can. Below `admin`
 * the invitations and every row action are left out, as the API would refuse
 * them — except "Leave workspace" on the caller's own row, which every role
 * but the `owner` has. The owner's role changes only by a transfer, so their
 * row offers nothing but, on their own, the way to it. At 390px the Joined
 * and Sent columns and the avatars step aside, so each row keeps who, the
 * role or status, and its actions on screen.
 *
 * Every way to invite reads "Invite people", and the page offers it once:
 * the toolbar's, or a solo owner's empty state in its place. The Invitations
 * list shows only while one is open — empty, it would offer the toolbar's
 * invite a second time. When a removal or a revoke lands, its row leaves
 * with the control that had focus, so focus moves to the row that took its
 * place, else the one above, else the invite. Pure: every write is a
 * callback, so tests and the gallery drive it.
 */
export function MembersView({
  workspaceName,
  meId,
  canManage,
  members,
  invitations,
  seatLimit,
  actions,
}: {
  workspaceName: string
  /** The signed-in User's `usr_` id, to mark their row. */
  meId: string
  /** The caller is `admin` or above (`ROLE_FLOOR.manageMembers`). */
  canManage: boolean
  members: readonly Member[]
  /** Every invitation, or null below `admin`, who may not read them. */
  invitations: readonly Invitation[] | null
  /** The envelope's `limits.seats`; null is unlimited. */
  seatLimit: number | null
  actions: MembersActions
}) {
  const open = invitations ? openInvitations(invitations) : null
  const used = invitations === null ? null : seatsUsed(members, invitations)
  const counter = used === null ? null : seatCounter(used, seatLimit)
  const solo = members.length === 1
  // Alone, with nobody on the way: once an invitation is out, the
  // Invitations list below says who is coming, and an empty state offering
  // one more invite would read as if nothing had been sent.
  const lonely = solo && (open === null || open.length === 0)
  // The toolbar (or a solo owner's empty state) already offers the invite,
  // so an empty invitations list would only offer it twice.
  const showInvitations = open !== null && open.length > 0
  // The empty state's own invite is the one a solo owner is offered.
  const inviteButton =
    canManage && !lonely ? (
      <Button
        size="sm"
        className="ml-auto"
        data-invite-trigger
        onClick={actions.onInvite}
      >
        <UserPlusIcon data-icon="inline-start" aria-hidden />
        Invite people
      </Button>
    ) : null
  const rootRef = useRef<HTMLDivElement>(null)
  const leaving = useDepartedRowFocus(rootRef, members, invitations)
  // A removal or a revoke that lands takes its row, and the focused control
  // with it: focus moves on from the row once it has gone.
  const rowActions: MembersActions = {
    ...actions,
    onRemove: (member) => {
      const left = leaving(member.user_id)
      return actions.onRemove(member).then(left)
    },
    onRevoke: (invitation) => {
      const left = leaving(invitation.id)
      return actions.onRevoke(invitation).then(left)
    },
  }
  const whoCanInvite = canManage ? null : (
    <p className="type-body text-muted-foreground">
      Ask {whoMay("manageMembers")} to invite people.
    </p>
  )

  return (
    <div ref={rootRef} className="flex flex-col gap-8">
      <SettingsSection
        title="Members"
        description="People in this workspace and their roles."
        className="[&>div]:px-0"
      >
        {counter || inviteButton || whoCanInvite ? (
          <div
            data-slot="members-toolbar"
            className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-4 py-3 sm:px-5"
          >
            {counter ? (
              <p
                data-slot="seat-counter"
                className="type-label text-muted-foreground"
              >
                <span data-numeric>{counter}</span>
              </p>
            ) : null}
            {whoCanInvite}
            {inviteButton}
          </div>
        ) : null}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4 type-label sm:pl-5">Member</TableHead>
              <TableHead className="type-label">Role</TableHead>
              <TableHead className="hidden type-label sm:table-cell">
                Joined
              </TableHead>
              <TableHead className="pr-4 text-right type-label sm:pr-5">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {members.map((member) => (
              <MemberRow
                key={member.user_id}
                member={member}
                me={member.user_id === meId}
                canManage={canManage}
                workspaceName={workspaceName}
                actions={rowActions}
              />
            ))}
          </TableBody>
        </Table>
        {lonely ? (
          <div className="border-t border-border p-5">
            <EmptyState
              icon={<UsersIcon aria-hidden />}
              title="It's just you so far"
              description="Invite teammates to work on projects together."
              action={
                canManage ? (
                  <Button
                    size="sm"
                    data-invite-trigger
                    onClick={actions.onInvite}
                  >
                    Invite people
                  </Button>
                ) : undefined
              }
            >
              <ConceptLink slug="concepts/member" />
            </EmptyState>
          </div>
        ) : null}
      </SettingsSection>

      {open && showInvitations ? (
        <SettingsSection
          title="Invitations"
          description="Pending invitations hold a seat for up to seven days."
          className="[&>div]:px-0"
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4 type-label sm:pl-5">Email</TableHead>
                <TableHead className="type-label">Status</TableHead>
                <TableHead className="hidden type-label md:table-cell">
                  Sent
                </TableHead>
                <TableHead className="pr-4 text-right type-label sm:pr-5">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {open.map((invitation) => (
                <InvitationRow
                  key={invitation.id}
                  invitation={invitation}
                  actions={rowActions}
                />
              ))}
            </TableBody>
          </Table>
        </SettingsSection>
      ) : null}
    </div>
  )
}

function MemberRow({
  member,
  me,
  canManage,
  workspaceName,
  actions,
}: {
  member: Member
  me: boolean
  canManage: boolean
  workspaceName: string
  actions: MembersActions
}) {
  const owner = member.role === "owner"
  const editable = canManage && !owner && !me
  const busy = actions.busyId === member.user_id
  const error = actions.errors[member.user_id]
  // Their access ends at once; their name stays where the Workspace's
  // history shows it (`users` is never purged).
  const consequence = `${member.name} loses access right away. Their name stays in the workspace's history.`

  return (
    <TableRow aria-busy={busy} data-row-id={member.user_id}>
      <TableCell wrap className="pl-4 sm:pl-5">
        <div className="flex items-center gap-3">
          <Avatar size="sm" className="max-sm:hidden">
            {member.avatar_url ? (
              <AvatarImage src={member.avatar_url} alt="" />
            ) : null}
            <AvatarFallback>{initials(member.name)}</AvatarFallback>
          </Avatar>
          <div className="flex min-w-18 flex-col">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-medium text-foreground">
              <span className="wrap-anywhere">{member.name}</span>
              {me ? <Badge variant="mono">You</Badge> : null}
            </span>
            <span className="text-xs wrap-anywhere text-muted-foreground">
              {member.email}
            </span>
          </div>
        </div>
      </TableCell>
      <TableCell wrap>
        <div className="flex max-w-64 flex-col items-start gap-1">
          {editable ? (
            <RoleSelect
              label={`Role for ${member.name}`}
              value={member.role as GrantableRole}
              disabled={busy}
              onChange={(role) => {
                if (role !== member.role) actions.onChangeRole(member, role)
              }}
            />
          ) : (
            <Badge variant="mono">{humanizeState(member.role)}</Badge>
          )}
          {owner && me ? (
            // Their own row: leaving waits on the transfer, which lives on
            // the General tab's danger zone.
            <>
              <span className="text-xs text-muted-foreground">
                To leave, transfer ownership first
              </span>
              <Link
                href={SETTINGS_ROUTES.general}
                className={buttonVariants({
                  variant: "link",
                  size: "sm",
                  className: "h-auto px-0",
                })}
              >
                Workspace settings
              </Link>
            </>
          ) : owner && canManage ? (
            <span className="text-xs text-muted-foreground">
              Changes only by transfer
            </span>
          ) : null}
          {error ? (
            <span role="alert" className="text-xs text-destructive">
              {error}
            </span>
          ) : null}
        </div>
      </TableCell>
      <TableCell className="hidden text-muted-foreground sm:table-cell">
        <Timestamp iso={member.created_at} />
      </TableCell>
      <TableCell className="pr-4 text-right sm:pr-5">
        {editable ? (
          <DangerConfirm
            trigger="Remove…"
            triggerVariant="ghost"
            triggerLabel={`Remove ${member.name}`}
            title={`Remove ${member.name}?`}
            consequence={consequence}
            typedName={member.name}
            confirmLabel="Remove member"
            pendingLabel="Removing…"
            pending={actions.removing}
            failure={actions.removeFailure}
            onConfirm={() => actions.onRemove(member)}
            onClose={actions.onRemoveClosed}
          />
        ) : me && !owner ? (
          <DangerConfirm
            trigger="Leave…"
            triggerVariant="ghost"
            triggerLabel={`Leave ${workspaceName}`}
            title={`Leave ${workspaceName}?`}
            consequence={LEAVE_CONSEQUENCE}
            typedName={workspaceName}
            confirmLabel="Leave workspace"
            pendingLabel="Leaving…"
            pending={actions.leaving}
            failure={actions.leaveFailure}
            onConfirm={actions.onLeave}
            onClose={actions.onLeaveClosed}
          />
        ) : null}
      </TableCell>
    </TableRow>
  )
}

function InvitationRow({
  invitation,
  actions,
}: {
  invitation: Invitation
  actions: MembersActions
}) {
  // Only a resend marks an invitation's row busy; a revoke shows in its
  // confirmation.
  const resending = actions.busyId === invitation.id
  const error = actions.errors[invitation.id]
  const planLimit = actions.planLimits[invitation.id]
  const expired = invitation.state === "expired"
  const resent = actions.resent.has(invitation.id) && !error

  return (
    <TableRow aria-busy={resending} data-row-id={invitation.id}>
      <TableCell wrap className="pl-4 sm:pl-5">
        <div className="flex min-w-18 flex-col">
          <span className="font-medium wrap-anywhere text-foreground">
            {invitation.email}
          </span>
          <span className="text-xs text-muted-foreground">
            {humanizeState(invitation.role)}
          </span>
        </div>
      </TableCell>
      <TableCell>
        <div className="flex flex-col items-start gap-1">
          <Badge variant={expired ? "warning" : "mono"}>
            {humanizeState(invitation.state)}
          </Badge>
          <span className="text-xs text-muted-foreground">
            {expired ? "Expired" : "Expires"}{" "}
            <Timestamp iso={invitation.expires_at} />
          </span>
        </div>
      </TableCell>
      <TableCell className="hidden text-muted-foreground md:table-cell">
        <Timestamp iso={invitation.created_at} />
      </TableCell>
      <TableCell wrap className="pr-4 text-right sm:pr-5">
        <div className="flex flex-col items-end gap-1">
          <div className="flex flex-col items-end gap-1 sm:flex-row sm:justify-end">
            <Button
              variant="ghost"
              size="sm"
              disabled={resending}
              aria-label={`Resend the invitation to ${invitation.email}`}
              onClick={() => actions.onResend(invitation)}
            >
              {resending ? "Resending…" : "Resend"}
            </Button>
            <DangerConfirm
              trigger="Revoke…"
              triggerVariant="ghost"
              triggerLabel={`Revoke the invitation to ${invitation.email}`}
              disabled={resending}
              title="Revoke this invitation?"
              consequence={revokeConsequence(invitation)}
              confirmLabel="Revoke invitation"
              pendingLabel="Revoking…"
              pending={actions.revoking}
              failure={actions.revokeFailure}
              onConfirm={() => actions.onRevoke(invitation)}
              onClose={actions.onRevokeClosed}
            />
          </div>
          {/* Mounted from the start, so the sentence is announced when it
              arrives rather than rendered into a region nobody is watching,
              as the verify notice's is. */}
          <span
            role="status"
            className={resent ? "text-xs text-muted-foreground" : "sr-only"}
          >
            {resent ? "New link sent." : null}
          </span>
          {planLimit ? (
            <div className="w-64 max-w-full text-left">
              <PlanLimitNotice
                limit={planLimit}
                remedy="Revoke an invitation or remove a member to free a seat."
              />
            </div>
          ) : error ? (
            <span role="alert" className="max-w-64 text-xs text-destructive">
              {error}
            </span>
          ) : null}
        </div>
      </TableCell>
    </TableRow>
  )
}

/** What can take focus in a row: its role picker, its links, its buttons. */
const FOCUSABLE =
  'a[href], button:not(:disabled), [role="combobox"]:not([aria-disabled="true"])'

/** A row that left its table, and the ids of that table's rows as it left. */
type DepartedRow = { rowId: string; siblings: readonly string[] }

/** A row of the tables under `container`, by its `data-row-id`. */
function rowOf(container: HTMLElement, rowId: string): HTMLElement | null {
  return container.querySelector<HTMLElement>(
    `[data-row-id="${CSS.escape(rowId)}"]`
  )
}

/**
 * Once `departed` has left the screen, focuses the last control of the row
 * that took its place in the same table, else of the nearest one above,
 * else the page's invite; false while the row is still there.
 */
function focusPast(container: HTMLElement, departed: DepartedRow): boolean {
  if (rowOf(container, departed.rowId)) return false
  const at = departed.siblings.indexOf(departed.rowId)
  const order = [
    ...departed.siblings.slice(at + 1),
    ...departed.siblings.slice(0, Math.max(at, 0)).reverse(),
  ]
  const controls = order
    .map((id) => [
      ...(rowOf(container, id)?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []),
    ])
    .find((found) => found.length > 0)
  const target =
    controls?.at(-1) ??
    container.querySelector<HTMLElement>("[data-invite-trigger]")
  target?.focus()
  return true
}

/**
 * Moves focus on from a row that leaves the tables under `root` — a removed
 * Member's, a revoked invitation's. Its own control had focus, and a dialog
 * closing back to a trigger that is gone would leave focus on the page's
 * body. Call the returned function as the write starts, while the row is
 * on screen, and what it returns once the write lands: focus moves as soon
 * as the row has gone, which may be after `members` or `invitations` —
 * what re-render the tables — next change.
 */
function useDepartedRowFocus(
  root: RefObject<HTMLElement | null>,
  members: readonly Member[],
  invitations: readonly Invitation[] | null
): (rowId: string) => () => void {
  const waiting = useRef<DepartedRow | null>(null)

  useEffect(() => {
    const container = root.current
    if (container && waiting.current && focusPast(container, waiting.current))
      waiting.current = null
  }, [root, members, invitations])

  return (rowId) => {
    const container = root.current
    const row = container ? rowOf(container, rowId) : null
    const departed: DepartedRow = {
      rowId,
      siblings: Array.from(
        row?.closest("tbody")?.querySelectorAll<HTMLElement>("[data-row-id]") ??
          [],
        (sibling) => sibling.dataset.rowId ?? ""
      ),
    }
    return () => {
      if (container && focusPast(container, departed)) return
      waiting.current = departed
    }
  }
}
