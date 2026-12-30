import "server-only"

import type { AuditEventEntry, Member } from "@acme/shared"

import { readMembers } from "@/features/members/read"
import { apiPage, type CursorPage } from "@/lib/api"
import { withSession } from "@/lib/session"

import { AUDIT_LOG_PAGE_SIZE, type AuditLogFilters } from "./audit-log-filters"

/**
 * The audit log's first page and the Members its sentences name, in one
 * request's time: `GET /workspaces/:workspaceId/audit-events` with the
 * filters, and the Members list beside it. Older pages are the client's
 * (`useAuditLog`).
 */
export async function readAuditLog(
  workspaceId: string,
  filters: AuditLogFilters
): Promise<{ page: CursorPage<AuditEventEntry>; members: Member[] }> {
  const [page, members] = await withSession((init) =>
    Promise.all([
      apiPage<AuditEventEntry>(`/workspaces/${workspaceId}/audit-events`, {
        ...init,
        query: filters,
        limit: AUDIT_LOG_PAGE_SIZE,
      }),
      readMembers(workspaceId, init),
    ])
  )
  return { page, members }
}
