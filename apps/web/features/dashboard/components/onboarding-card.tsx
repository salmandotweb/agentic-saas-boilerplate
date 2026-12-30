"use client"

import { ONBOARDING_STEP, type OnboardingStep } from "@acme/shared/constants"
import type { MemberRole } from "@acme/shared/constants/enums"
import { useRouter } from "next/navigation"
import { useState } from "react"
import { toast } from "sonner"

import { problemDetail } from "@/features/auth/problem"
import { InviteDialog } from "@/features/members/components/invite-dialog"
import { useInviteRun } from "@/features/members/hooks/use-invite-run"
import { useRefreshInvitations } from "@/features/members/hooks/use-members"
import { CreateProjectDialog } from "@/features/projects/components/new-project"
import { useUpdateWorkspace } from "@/features/settings/hooks/use-workspace-settings"
import {
  workspaceFailure,
  workspaceFieldErrors,
} from "@/features/settings/workspace-form"
import { useDismissOnboarding } from "@/hooks/use-session"
import { roleAllows } from "@/lib/roles"

import { OnboardingCardView } from "./onboarding-card-view"

/**
 * The onboarding card as a container (scope 08): the steps the dashboard
 * derived on the server, and the three writes that complete a step without
 * leaving the dashboard — the rename the settings form sends, the invite
 * dialog the Members page uses, and the new-project dialog — plus "Dismiss",
 * which hides the card for this User whatever is left.
 *
 * The steps are derived from what the server read, so each write ends with a
 * route refresh that derives them again: the step ticks in place, and the
 * card is gone once all three hold. The invite dialog's refresh waits for the
 * dialog to close, so a run of invitations is never unmounted mid-way when
 * the last step ticks.
 *
 * The write that closes the last open step also says so in a toast
 * (`SETUP_COMPLETE`): the refresh takes the card away, so the card cannot.
 */
export function OnboardingCard({
  workspace,
  steps,
  seatsUsed,
}: {
  workspace: {
    id: string
    name: string
    role: MemberRole
    /** The envelope's `limits.seats`; null is unlimited. */
    seats: number | null
    /** The envelope's `limits.projects`; null is unlimited. */
    projects: number | null
  }
  steps: Readonly<Record<OnboardingStep, boolean>>
  /** Members plus pending invitations, as the dashboard read them. */
  seatsUsed: number
}) {
  const router = useRouter()
  const rename = useUpdateWorkspace(workspace.id)
  const dismiss = useDismissOnboarding()
  const refreshInvitations = useRefreshInvitations(workspace.id)
  const inviteRun = useInviteRun(workspace.id, refreshInvitations)
  const [inviting, setInviting] = useState(false)
  const [creating, setCreating] = useState(false)
  const canInvite = roleAllows(workspace.role, "manageMembers")

  // Each address sent in this run holds a seat the server read did not see.
  const sent = Object.values(inviteRun.results).filter(
    (result) => result.status === "sent"
  ).length

  /** Toast when `step` was the one step still open, before the card goes. */
  const completed = (step: OnboardingStep) => {
    if (finishesSetup(steps, step)) toast.success(SETUP_COMPLETE)
  }

  return (
    <>
      <OnboardingCardView
        workspaceName={workspace.name}
        steps={steps}
        canRename={roleAllows(workspace.role, "editWorkspace")}
        canInvite={canInvite}
        canCreateProject={roleAllows(workspace.role, "editProjects")}
        onRename={(name) =>
          rename.mutate(
            { name },
            { onSuccess: () => completed("name_workspace") }
          )
        }
        // A saved name holds the field until the refreshed steps tick it.
        renaming={rename.isPending || rename.isSuccess}
        renameFailure={
          rename.error
            ? (workspaceFieldErrors(rename.error, rename.variables).name ??
              workspaceFailure(rename.error, rename.variables))
            : null
        }
        onRenameCancel={() => rename.reset()}
        onInvite={() => setInviting(true)}
        onCreateProject={() => setCreating(true)}
        onDismiss={() => dismiss.mutate()}
        dismissing={dismiss.isPending}
        dismissFailure={dismiss.error ? problemDetail(dismiss.error) : null}
      />
      {canInvite ? (
        <InviteDialog
          open={inviting}
          onOpenChange={(next) => {
            setInviting(next)
            if (next) return
            inviteRun.reset()
            if (sent === 0) return
            completed("invite_teammate")
            router.refresh()
          }}
          seats={{ used: seatsUsed + sent, limit: workspace.seats }}
          sending={inviteRun.sending}
          results={inviteRun.results}
          onSend={inviteRun.send}
        />
      ) : null}
      {creating ? (
        // Mounted only while open; a created Project's overview opens.
        <CreateProjectDialog
          workspaceId={workspace.id}
          projectLimit={workspace.projects}
          role={workspace.role}
          open
          onOpenChange={setCreating}
          onCreated={() => completed("create_project")}
        />
      ) : null}
    </>
  )
}

/** What the toast says once the last open step is done. */
export const SETUP_COMPLETE = "Your workspace is set up"

/**
 * Whether completing `step` completes the card: it is open, and every other
 * step already holds.
 */
export function finishesSetup(
  steps: Readonly<Record<OnboardingStep, boolean>>,
  step: OnboardingStep
): boolean {
  return (
    !steps[step] &&
    ONBOARDING_STEP.every((each) => each === step || steps[each])
  )
}
