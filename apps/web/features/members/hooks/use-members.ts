"use client"

import { IDEMPOTENCY_KEY_HEADER } from "@acme/shared/constants"
import type { GrantableRole, Invitation, Member } from "@acme/shared/schemas"
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { useRouter } from "next/navigation"

import { api, apiData } from "@/lib/api"
import { HOME_ROUTE } from "@/lib/routes"

import { readInvitations, readMembers } from "../read"

/**
 * The Members page's data (scope 02): the Workspace's Members, any Member
 * may read them; and its invitations, `admin` and above. Each list is read
 * whole — the seat counter is their two counts — and every write invalidates
 * the list it changed, so the table and the counter move together.
 */

export const memberKeys = {
  all: ["members"] as const,
  list: (workspaceId: string) =>
    [...memberKeys.all, "list", workspaceId] as const,
}

export const invitationKeys = {
  all: ["invitations"] as const,
  list: (workspaceId: string) =>
    [...invitationKeys.all, "list", workspaceId] as const,
}

export function membersOptions(workspaceId: string) {
  return queryOptions({
    queryKey: memberKeys.list(workspaceId),
    queryFn: ({ signal }) => readMembers(workspaceId, { signal }),
  })
}

export function invitationsOptions(workspaceId: string) {
  return queryOptions({
    queryKey: invitationKeys.list(workspaceId),
    queryFn: ({ signal }) => readInvitations(workspaceId, { signal }),
  })
}

/** The Members, seeded with the page's server read. */
export function useMembers(workspaceId: string, initialData: Member[]) {
  return useQuery({ ...membersOptions(workspaceId), initialData })
}

/**
 * The invitations, for a caller who may manage them; `null` initial data
 * (below `admin`) leaves the query off, since the API would refuse it.
 */
export function useInvitations(
  workspaceId: string,
  initialData: Invitation[] | null
) {
  return useQuery({
    ...invitationsOptions(workspaceId),
    initialData: initialData ?? undefined,
    enabled: initialData !== null,
  })
}

function useInvalidate(key: readonly unknown[]) {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: key })
}

/**
 * `PATCH /workspaces/:workspaceId/members/:userId` — a Member's role, never
 * `owner` (that is a transfer) and never above the caller's own; the
 * owner's row is `409`.
 */
export function useSetMemberRole(workspaceId: string) {
  const invalidate = useInvalidate(memberKeys.list(workspaceId))
  return useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: GrantableRole }) =>
      apiData<Member>(`/workspaces/${workspaceId}/members/${userId}`, {
        method: "PATCH",
        body: { role },
      }),
    onSettled: invalidate,
  })
}

/**
 * `DELETE /workspaces/:workspaceId/members/:userId` — their access ends at
 * once; the name on every audit event they caused stays (`users` is never purged).
 */
export function useRemoveMember(workspaceId: string) {
  const invalidate = useInvalidate(memberKeys.list(workspaceId))
  return useMutation({
    mutationFn: (userId: string) =>
      api<void>(`/workspaces/${workspaceId}/members/${userId}`, {
        method: "DELETE",
      }),
    onSuccess: invalidate,
  })
}

/**
 * "Leave workspace": `DELETE …/members/:userId` with the caller's own id,
 * which every role but the `owner` may do (scope 02). The Workspace is gone
 * from the envelope once it commits, so the caller lands on the dashboard of
 * the Workspace the envelope then resolves — `activeWorkspace()` passes over
 * a `last_workspace_id` the caller is no longer in — or, with none left, on
 * the page that says so.
 */
export function useLeaveWorkspace(workspaceId: string, userId: string) {
  const router = useRouter()
  return useMutation({
    mutationFn: () =>
      api<void>(`/workspaces/${workspaceId}/members/${userId}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      router.replace(HOME_ROUTE)
      router.refresh()
    },
  })
}

/**
 * `POST /workspaces/:workspaceId/members` for one address. The invite dialog
 * sends one per address, in order, so each refusal lands beside its own
 * address (scope 02 § UI); it refreshes the list itself once all are sent.
 * Each carries the `Idempotency-Key` its caller keeps for that address and
 * role, so sending it again after an answer that never came is answered with
 * the first invitation rather than a second link (architecture 04 §
 * Idempotency).
 */
export function useInviteMember(workspaceId: string) {
  return useMutation({
    mutationFn: ({
      email,
      role,
      idempotencyKey,
    }: {
      email: string
      role: GrantableRole
      idempotencyKey: string
    }) =>
      apiData<Invitation>(`/workspaces/${workspaceId}/members`, {
        method: "POST",
        body: { email, role },
        headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
      }),
  })
}

/** Refreshes the invitations after the dialog's run of sends. */
export function useRefreshInvitations(workspaceId: string) {
  return useInvalidate(invitationKeys.list(workspaceId))
}

/** `POST …/invitations/:invitationId/resend` — a new link on the same row. */
export function useResendInvitation(workspaceId: string) {
  const invalidate = useInvalidate(invitationKeys.list(workspaceId))
  return useMutation({
    mutationFn: (invitationId: string) =>
      apiData<Invitation>(
        `/workspaces/${workspaceId}/invitations/${invitationId}/resend`,
        { method: "POST" }
      ),
    onSettled: invalidate,
  })
}

/** `DELETE …/invitations/:invitationId` — the link stops working. */
export function useRevokeInvitation(workspaceId: string) {
  const invalidate = useInvalidate(invitationKeys.list(workspaceId))
  return useMutation({
    mutationFn: (invitationId: string) =>
      api<void>(`/workspaces/${workspaceId}/invitations/${invitationId}`, {
        method: "DELETE",
      }),
    onSettled: invalidate,
  })
}
