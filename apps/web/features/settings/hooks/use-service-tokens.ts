"use client"

import type {
  CreateServiceToken,
  CreatedServiceToken,
  ServiceToken,
} from "@acme/shared/schemas"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { api, apiAll, apiData } from "@/lib/api"

/**
 * The Workspace's service tokens (scope 05): the list, read only when the
 * caller may manage them (`admin` and above), a create whose answer carries
 * the secret once — never cached (`gcTime: 0`) — and a revoke. Each write
 * reads the list again.
 */
export function useServiceTokens(workspaceId: string, enabled: boolean) {
  const queryClient = useQueryClient()
  const key = ["workspaces", workspaceId, "service-tokens"]
  const path = `/workspaces/${workspaceId}/service-tokens`
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => apiAll<ServiceToken>(path, { signal }),
    enabled,
  })
  const invalidate = () => queryClient.invalidateQueries({ queryKey: key })
  const create = useMutation({
    gcTime: 0,
    mutationFn: (values: CreateServiceToken) =>
      apiData<CreatedServiceToken>(path, { method: "POST", body: values }),
    onSuccess: invalidate,
  })
  const revoke = useMutation({
    mutationFn: (id: string) => api(`${path}/${id}`, { method: "DELETE" }),
    onSuccess: invalidate,
  })
  return { query, create, revoke }
}
