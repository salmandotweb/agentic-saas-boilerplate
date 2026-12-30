"use client"

import type { AiGeneration } from "@acme/shared"
import { IDEMPOTENCY_KEY_HEADER } from "@acme/shared/constants"
import type { CreateAiGeneration } from "@acme/shared/schemas"
import {
  type InfiniteData,
  infiniteQueryOptions,
  type QueryClient,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"

import { apiData, type CursorPage } from "@/lib/api"

import {
  GENERATION_POLL_MS,
  mergeNewest,
  pollReach,
  withGeneration,
} from "../generations"
import { readGenerations } from "../read"

export const aiKeys = {
  all: ["ai-generations"] as const,
  list: (workspaceId: string) => [...aiKeys.all, "list", workspaceId] as const,
  poll: (workspaceId: string, reach: number) =>
    [...aiKeys.all, "poll", workspaceId, reach] as const,
}

type GenerationPages = InfiniteData<CursorPage<AiGeneration>, string | null>

/**
 * The active Workspace's generations, newest first (scope 07): the first
 * page is the server's, each older one follows the last page's cursor. It
 * never reads its pages again on a timer — an infinite query refetches every
 * page it holds, one request each — so a pending generation is followed by
 * `useGenerationPoll` instead.
 */
export function generationsOptions(
  workspaceId: string,
  firstPage: CursorPage<AiGeneration>
) {
  return infiniteQueryOptions({
    queryKey: aiKeys.list(workspaceId),
    queryFn: ({ pageParam, signal }) =>
      readGenerations(workspaceId, pageParam, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => (last.has_more ? last.next_cursor : undefined),
    initialData: { pages: [firstPage], pageParams: [null] },
  })
}

/**
 * One poll: the newest `reach` generations, read again from the top in one
 * request and folded into the list as it lands (`mergeNewest`), whatever the
 * list holds below them. Always read afresh; a failure says nothing — the
 * next poll tries again — and never toasts a `429`.
 */
export function generationPollOptions(
  queryClient: QueryClient,
  workspaceId: string,
  reach: number
) {
  return queryOptions({
    queryKey: aiKeys.poll(workspaceId, reach),
    queryFn: async ({ signal }) => {
      const newest = await readGenerations(workspaceId, null, { signal }, reach)
      queryClient.setQueryData<GenerationPages>(
        aiKeys.list(workspaceId),
        (data) => mergeNewest(data, newest)
      )
      return newest
    },
    refetchInterval: GENERATION_POLL_MS,
    staleTime: 0,
    gcTime: 0,
    meta: { skipRateLimitToast: true },
  })
}

/**
 * While the list holds a queued or running generation, reads the newest
 * ones again every `GENERATION_POLL_MS` — one request each time, down to the
 * oldest pending one (`pollReach`), not one per page loaded — and stops once
 * every one has settled. A tab in the background does not poll.
 */
export function useGenerationPoll(
  workspaceId: string,
  data: InfiniteData<CursorPage<AiGeneration>, unknown> | undefined
): void {
  const queryClient = useQueryClient()
  const reach = pollReach(data)
  useQuery({
    ...generationPollOptions(queryClient, workspaceId, reach),
    enabled: reach > 0,
  })
}

/**
 * `POST /workspaces/:workspaceId/ai-generations` — `member` and above. The
 * API answers at once with the `queued` generation, which joins the top of
 * the list, and the list polls until the worker settles it (ADR-010). It
 * carries the `Idempotency-Key` its caller keeps for that prompt, so asking
 * again after an answer that never came is answered with the first
 * generation rather than a second one (architecture 04 § Idempotency).
 */
export function useCreateGeneration(workspaceId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      body,
      idempotencyKey,
    }: {
      body: CreateAiGeneration
      idempotencyKey: string
    }) =>
      apiData<AiGeneration>(`/workspaces/${workspaceId}/ai-generations`, {
        method: "POST",
        body,
        headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
      }),
    onSuccess: (generation) => {
      queryClient.setQueryData<GenerationPages>(
        aiKeys.list(workspaceId),
        (data) => withGeneration(data, generation)
      )
    },
  })
}
