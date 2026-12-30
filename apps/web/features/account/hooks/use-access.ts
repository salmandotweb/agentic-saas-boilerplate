"use client"

import type {
  LinkedIdentity,
  OAuthProviderAvailability,
} from "@acme/shared/schemas"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { api } from "@/lib/api"

import { readIdentities, readOAuthProviders } from "../read"

/** The sign-in providers on offer; `initialData` is a page's server read. */
export function useOAuthProviders(initialData?: OAuthProviderAvailability[]) {
  return useQuery({
    queryKey: ["oauth-providers"],
    queryFn: ({ signal }) => readOAuthProviders({ signal }),
    initialData,
    retry: false,
  })
}

/** The accounts linked for signing in; `initialData` is a page's server read. */
export function useIdentities(initialData?: LinkedIdentity[]) {
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: ["account", "identities"],
    queryFn: ({ signal }) => readIdentities({ signal }),
    initialData,
  })
  const unlink = useMutation({
    mutationFn: (id: string) =>
      api(`/auth/identities/${id}`, { method: "DELETE" }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["account", "identities"] }),
  })
  return { query, unlink }
}
