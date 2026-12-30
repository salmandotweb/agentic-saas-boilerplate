"use client"

import { useCreateWorkspace } from "../hooks/use-workspace-settings"
import { workspaceFailure, workspaceFieldErrors } from "../workspace-form"
import { NewWorkspaceDialog } from "./new-workspace-dialog"

/**
 * The create-workspace dialog with its write, opened from the switcher's
 * "Create workspace" (scope 02). Once the Workspace exists the dialog closes
 * and `onCreated` switches to it, so the caller lands on its `/dashboard`.
 */
export function CreateWorkspaceDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The new Workspace's `ws_` id, once it exists. */
  onCreated: (workspaceId: string) => void
}) {
  const create = useCreateWorkspace()

  return (
    <NewWorkspaceDialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        if (!next) create.reset()
      }}
      status={create.isPending ? "creating" : "idle"}
      serverErrors={workspaceFieldErrors(create.error, create.variables)}
      failure={workspaceFailure(create.error, create.variables)}
      onSubmit={(body) =>
        create.mutate(body, {
          onSuccess: (workspace) => {
            onOpenChange(false)
            create.reset()
            onCreated(workspace.id)
          },
        })
      }
    />
  )
}
