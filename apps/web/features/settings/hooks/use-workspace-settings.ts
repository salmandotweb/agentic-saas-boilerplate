"use client"

import type {
  CreateWorkspace,
  TransferWorkspace,
  UpdateWorkspace,
  Workspace,
} from "@acme/shared/schemas"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { memberKeys } from "@/features/members/hooks/use-members"
import { api, apiData } from "@/lib/api"
import { HOME_ROUTE } from "@/lib/routes"

/**
 * The Workspace's own writes (scope 02). Each changes the session
 * envelope — its name and slug in the switcher, or the Workspace gone from it
 * — so each ends by refreshing the route: the `(app)` layout reads
 * `GET /auth/me` afresh and every client component sees the change.
 */

/**
 * `POST /workspaces` — "Create workspace" in the switcher (scope 02): a
 * further Workspace the caller owns, seeded like a sign-up's. It changes
 * nothing the caller is in until they switch to it, so the route is not read
 * again here; the caller switches with `useSwitchWorkspace`, which writes
 * `last_workspace_id`, lands on its `/dashboard` and refreshes the envelope.
 * An account that already owns `maxWorkspacesPerOwner` is `409`.
 */
export function useCreateWorkspace() {
  return useMutation({
    mutationFn: (body: CreateWorkspace) =>
      apiData<Workspace>("/workspaces", { method: "POST", body }),
  })
}

/**
 * `PATCH /workspaces/:workspaceId` — a merge-patch of `name` and `slug`,
 * `admin` and above. A slug another Workspace holds is suffixed by the API,
 * so the answer, not the request, is what was saved.
 */
export function useUpdateWorkspace(workspaceId: string) {
  const router = useRouter()
  return useMutation({
    mutationFn: (body: UpdateWorkspace) =>
      apiData<Workspace>(`/workspaces/${workspaceId}`, {
        method: "PATCH",
        body,
      }),
    onSuccess: () => router.refresh(),
  })
}

/**
 * `POST /workspaces/:workspaceId/transfer` — the `owner`'s alone (scope 02):
 * the Member named becomes the owner and the caller an admin. The caller's
 * role in the envelope changes with it, so the route is read again — the
 * danger zone turns to what an admin sees — and the Members list, whose
 * roles both moved, is refetched. Takes the Member rather than the bare id,
 * so the row can say who owns the Workspace now.
 */
export function useTransferWorkspace(workspaceId: string) {
  const router = useRouter()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (newOwner: { user_id: string; name: string }) =>
      apiData<Workspace>(`/workspaces/${workspaceId}/transfer`, {
        method: "POST",
        body: { user_id: newOwner.user_id } satisfies TransferWorkspace,
      }),
    onSuccess: async () => {
      router.refresh()
      await queryClient.invalidateQueries({
        queryKey: memberKeys.list(workspaceId),
      })
    },
  })
}

/**
 * `DELETE /workspaces/:workspaceId` — the `owner`'s alone; a hard delete that
 * cascades, the audit log included. The caller lands on the
 * dashboard of the Workspace the envelope now resolves: `last_workspace_id`
 * names one that is gone, so `activeWorkspace()` falls back to the first
 * left, or to none. The switcher changes under them there, so a toast — the
 * root layout's, which outlives the move — says the delete went through.
 */
export function useDeleteWorkspace(workspaceId: string, workspaceName: string) {
  const router = useRouter()
  return useMutation({
    mutationFn: () =>
      api<void>(`/workspaces/${workspaceId}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(`${workspaceName} deleted`)
      router.replace(HOME_ROUTE)
      router.refresh()
    },
  })
}
