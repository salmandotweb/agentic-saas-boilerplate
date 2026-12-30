"use client"

import type { GrantableRole, Invitation, Member } from "@acme/shared/schemas"
import type { PlanLimitReached } from "@acme/shared/types/problem"
import { useRouter } from "next/navigation"
import { useState } from "react"
import { toast } from "sonner"

import { problemDetail } from "@/features/auth/problem"
import { planLimitOf } from "@/lib/api"
import { SETTINGS_ROUTES } from "@/lib/routes"

import { useInviteRun } from "../hooks/use-invite-run"
import {
  useInvitations,
  useLeaveWorkspace,
  useMembers,
  useRefreshInvitations,
  useRemoveMember,
  useResendInvitation,
  useRevokeInvitation,
  useSetMemberRole,
} from "../hooks/use-members"
import { seatsUsed } from "../seats"
import { InviteDialog } from "./invite-dialog"
import { MembersView } from "./members-view"

/** What a role change that landed says: "Sam Reyes is now a viewer". */
export function roleChangedMessage(name: string, role: GrantableRole): string {
  return `${name} is now ${role === "admin" ? "an" : "a"} ${role}`
}

/**
 * Settings → Members as a container: the two lists from the page's server
 * read, kept fresh by React Query, and every write wired to its row. A
 * failure stays on the row it belongs to (`role="alert"`), since the control
 * that caused it is still on screen; a role change, a removal and a revoke
 * that land say so in a toast, since the row just settles or goes.
 */
export function Members({
  workspace,
  meId,
  canManage,
  initialMembers,
  initialInvitations,
  inviteOnArrival = false,
}: {
  workspace: { id: string; name: string; seats: number | null }
  meId: string
  canManage: boolean
  initialMembers: Member[]
  /** Null below `admin`, who may not read invitations. */
  initialInvitations: Invitation[] | null
  /**
   * `?invite=1` (`INVITE_MEMBERS_ROUTE`, the palette's "Invite a member"):
   * the invite dialog is open as the page arrives, for a caller who may
   * invite.
   */
  inviteOnArrival?: boolean
}) {
  const router = useRouter()
  const members = useMembers(workspace.id, initialMembers)
  const invitations = useInvitations(workspace.id, initialInvitations)
  const setRole = useSetMemberRole(workspace.id)
  const remove = useRemoveMember(workspace.id)
  const resend = useResendInvitation(workspace.id)
  const revoke = useRevokeInvitation(workspace.id)
  const leave = useLeaveWorkspace(workspace.id, meId)
  const refreshInvitations = useRefreshInvitations(workspace.id)
  // The seat counter moves with each one sent.
  const inviteRun = useInviteRun(workspace.id, refreshInvitations)

  const [busyId, setBusyId] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [planLimits, setPlanLimits] = useState<
    Record<string, PlanLimitReached>
  >({})
  const [resent, setResent] = useState<ReadonlySet<string>>(new Set())
  const [inviting, setInviting] = useState(inviteOnArrival && canManage)

  const memberRows = members.data ?? initialMembers
  const invitationRows = canManage ? (invitations.data ?? []) : null

  function settle(id: string, error: unknown) {
    setErrors((current) => {
      const next = { ...current }
      if (error) next[id] = problemDetail(error)
      else delete next[id]
      return next
    })
    // A resend past `seats` names the limit, as the invite dialog does.
    const limit = error ? planLimitOf(error) : null
    setPlanLimits((current) => {
      const next = { ...current }
      if (limit) next[id] = limit
      else delete next[id]
      return next
    })
  }

  /** Runs one row's write, marking the row busy and keeping its outcome. */
  async function run(id: string, write: () => Promise<unknown>) {
    setBusyId(id)
    settle(id, null)
    try {
      await write()
      return true
    } catch (error) {
      settle(id, error)
      return false
    } finally {
      setBusyId(null)
    }
  }

  return (
    <>
      <MembersView
        workspaceName={workspace.name}
        meId={meId}
        canManage={canManage}
        members={memberRows}
        invitations={invitationRows}
        seatLimit={workspace.seats}
        actions={{
          busyId,
          errors,
          planLimits,
          resent,
          onInvite: () => setInviting(true),
          onChangeRole: (member, role) => {
            void run(member.user_id, () =>
              setRole.mutateAsync({ userId: member.user_id, role })
            ).then((changed) => {
              if (changed) toast.success(roleChangedMessage(member.name, role))
            })
          },
          onRemove: (member) =>
            remove.mutateAsync(member.user_id).then(() => {
              toast.success(`${member.name} removed`)
            }),
          removing: remove.isPending,
          removeFailure: remove.error ? problemDetail(remove.error) : null,
          onRemoveClosed: () => remove.reset(),
          onResend: (invitation) => {
            void run(invitation.id, () =>
              resend.mutateAsync(invitation.id)
            ).then((sent) => {
              if (sent)
                setResent((current) => new Set(current).add(invitation.id))
            })
          },
          onRevoke: (invitation) =>
            revoke.mutateAsync(invitation.id).then(() => {
              toast.success(`Invitation to ${invitation.email} revoked`)
            }),
          revoking: revoke.isPending,
          revokeFailure: revoke.error ? problemDetail(revoke.error) : null,
          onRevokeClosed: () => revoke.reset(),
          onLeave: () => leave.mutateAsync(),
          // Held once left, while the dashboard it lands on loads.
          leaving: leave.isPending || leave.isSuccess,
          leaveFailure: leave.error ? problemDetail(leave.error) : null,
          onLeaveClosed: () => leave.reset(),
        }}
      />
      {canManage ? (
        <InviteDialog
          open={inviting}
          onOpenChange={(next) => {
            setInviting(next)
            if (next) return
            inviteRun.reset()
            // Closed, the dialog leaves the URL too: a reload does not reopen it.
            if (inviteOnArrival) router.replace(SETTINGS_ROUTES.members)
          }}
          seats={{
            used: seatsUsed(memberRows, invitationRows ?? []),
            limit: workspace.seats,
          }}
          sending={inviteRun.sending}
          results={inviteRun.results}
          onSend={inviteRun.send}
        />
      ) : null}
    </>
  )
}
