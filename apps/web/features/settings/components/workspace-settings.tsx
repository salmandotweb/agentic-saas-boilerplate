"use client"

import type { Member } from "@acme/shared/schemas"
import { useQuery } from "@tanstack/react-query"
import { useState } from "react"

import { problemDetail } from "@/features/auth/problem"
import { membersOptions } from "@/features/members/hooks/use-members"
import type { SessionWorkspace } from "@/lib/active-workspace"
import { roleAllows } from "@/lib/roles"

import {
  useDeleteWorkspace,
  useTransferWorkspace,
  useUpdateWorkspace,
} from "../hooks/use-workspace-settings"
import {
  savedNotice,
  workspaceFailure,
  workspaceFieldErrors,
} from "../workspace-form"
import {
  transferCandidates,
  WorkspaceDangerZone,
} from "./workspace-danger-zone"
import { WorkspaceGeneralForm } from "./workspace-general-form"

/**
 * `/settings`'s containers: the only parts of the page that write. The
 * Workspace and the caller's role come from the session envelope the page
 * read, and a save refreshes it, so the switcher and this form show the
 * stored name at once.
 */

export function WorkspaceGeneral({
  workspace,
}: {
  workspace: SessionWorkspace
}) {
  const update = useUpdateWorkspace(workspace.id)
  const [notice, setNotice] = useState<string | null>(null)
  const saved = { name: workspace.name, slug: workspace.slug }

  return (
    <WorkspaceGeneralForm
      // A refreshed envelope starts the form again from what was stored.
      key={`${saved.name}\n${saved.slug}`}
      workspaceId={workspace.id}
      saved={saved}
      editable={roleAllows(workspace.role, "editWorkspace")}
      status={update.isPending ? "saving" : "idle"}
      serverErrors={workspaceFieldErrors(update.error, update.variables)}
      failure={workspaceFailure(update.error, update.variables)}
      notice={notice}
      onSubmit={(patch) => {
        setNotice(null)
        update.mutate(patch, {
          onSuccess: (stored) => setNotice(savedNotice(patch, stored.slug)),
        })
      }}
    />
  )
}

/**
 * The danger zone's two writes. The Members a transfer can go to are the
 * page's server read, for the `owner` alone (null below, where the row is
 * disabled), kept fresh under the Members page's own query key.
 */
export function WorkspaceDanger({
  workspace,
  meId,
  initialMembers,
}: {
  workspace: SessionWorkspace
  /** The signed-in User's `usr_` id, left out of the new owners offered. */
  meId: string
  initialMembers: Member[] | null
}) {
  const remove = useDeleteWorkspace(workspace.id, workspace.name)
  const transfer = useTransferWorkspace(workspace.id)
  const members = useQuery({
    ...membersOptions(workspace.id),
    initialData: initialMembers ?? undefined,
    enabled: initialMembers !== null,
  })

  return (
    <WorkspaceDangerZone
      workspaceName={workspace.name}
      transfer={{
        allowed: roleAllows(workspace.role, "transferWorkspace"),
        candidates: transferCandidates(members.data ?? [], meId),
        pending: transfer.isPending,
        failure: transfer.error ? problemDetail(transfer.error) : null,
        transferredTo: transfer.isSuccess
          ? (transfer.variables?.name ?? null)
          : null,
        onTransfer: (newOwner) => transfer.mutateAsync(newOwner),
        onDismissFailure: () => transfer.reset(),
      }}
      canDelete={roleAllows(workspace.role, "deleteWorkspace")}
      deleting={remove.isPending || remove.isSuccess}
      failure={remove.error ? problemDetail(remove.error) : null}
      onDelete={() => remove.mutateAsync()}
      onDismissFailure={() => remove.reset()}
    />
  )
}
