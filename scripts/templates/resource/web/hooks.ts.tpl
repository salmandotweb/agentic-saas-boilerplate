"use client"

import { IDEMPOTENCY_KEY_HEADER } from "@acme/shared/constants"
import type {
  __Pascal__,
  Create__Pascal__,
  Update__Pascal__,
} from "@acme/shared/schemas"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { api, apiData } from "@/lib/api"
import { __camel__Path, APP_ROUTES } from "@/lib/routes"

/** The cache keys a client-side read of __humans__ uses; the writes below clear them. */
export const __camel__Keys = {
  all: ["__kebabs__"] as const,
  detail: (__camel__Id: string) =>
    [...__camel__Keys.all, "detail", __camel__Id] as const,
  list: (workspaceId: string) =>
    [...__camel__Keys.all, "list", workspaceId] as const,
}

/**
 * `POST /workspaces/:workspaceId/__kebabs__` — `member` and above. The page
 * moves to the new __human__. It carries the `Idempotency-Key` its caller
 * keeps for that body, so creating it again after an answer that never came
 * is answered with the first one rather than a second (architecture 04 §
 * Idempotency).
 */
export function useCreate__Pascal__(workspaceId: string) {
  const router = useRouter()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      body,
      idempotencyKey,
    }: {
      body: Create__Pascal__
      idempotencyKey: string
    }) =>
      apiData<__Pascal__>(`/workspaces/${workspaceId}/__kebabs__`, {
        method: "POST",
        body,
        headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
      }),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({
        queryKey: __camel__Keys.list(workspaceId),
      })
      router.push(__camel__Path(created.id))
    },
  })
}

/**
 * `PATCH /__kebabs__/:__camel__Id` — `member` and above. The page shows the
 * stored row afterwards.
 */
export function useUpdate__Pascal__(
  __camel__: Pick<__Pascal__, "id" | "workspace_id">
) {
  const router = useRouter()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: Update__Pascal__) =>
      apiData<__Pascal__>(`/__kebabs__/${__camel__.id}`, {
        method: "PATCH",
        body,
      }),
    onSuccess: async (stored) => {
      queryClient.setQueryData(__camel__Keys.detail(__camel__.id), stored)
      await queryClient.invalidateQueries({
        queryKey: __camel__Keys.list(__camel__.workspace_id),
      })
      router.refresh()
    },
  })
}

/**
 * `DELETE /__kebabs__/:__camel__Id` — `member` and above. Lands on the list
 * with a toast naming what went, so a list left empty by it still says the
 * delete worked.
 */
export function useDelete__Pascal__(
  __camel__: Pick<__Pascal__, "id" | "workspace_id" | "name">
) {
  const router = useRouter()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      api<void>(`/__kebabs__/${__camel__.id}`, { method: "DELETE" }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: __camel__Keys.list(__camel__.workspace_id),
      })
      router.replace(APP_ROUTES.__camels__)
      router.refresh()
      toast.success(`${__camel__.name} deleted`)
    },
  })
}
