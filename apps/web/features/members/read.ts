import { MAX_PAGE_SIZE } from "@acme/shared/constants"
import type { Invitation, Member } from "@acme/shared/schemas"

import { apiAll } from "@/lib/api"

/**
 * The Members page's two reads, whole — the seat counter is their two counts
 * (scope 06). Plain functions, so the page's server read and the client's
 * queries share them; the server passes the forwarded session cookie in
 * `init`, the browser sends its own.
 */

type ReadInit = { headers?: Record<string, string>; signal?: AbortSignal }

/** `GET /workspaces/:workspaceId/members`, every page, in joining order. */
export async function readMembers(
  workspaceId: string,
  init: ReadInit = {}
): Promise<Member[]> {
  const { data } = await apiAll<Member>(`/workspaces/${workspaceId}/members`, {
    ...init,
    limit: MAX_PAGE_SIZE,
  })
  return data
}

/**
 * `GET /workspaces/:workspaceId/invitations`, every page, newest first —
 * `admin` and above, every state included (each carries its derived one).
 */
export async function readInvitations(
  workspaceId: string,
  init: ReadInit = {}
): Promise<Invitation[]> {
  const { data } = await apiAll<Invitation>(
    `/workspaces/${workspaceId}/invitations`,
    { ...init, limit: MAX_PAGE_SIZE }
  )
  return data
}
