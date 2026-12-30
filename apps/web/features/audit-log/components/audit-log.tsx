"use client"

import type { AuditEventEntry, Member } from "@acme/shared"
import { useInfiniteQuery } from "@tanstack/react-query"
import { useRouter } from "next/navigation"

import { problemDetail } from "@/features/auth/problem"
import { apiPage, type CursorPage } from "@/lib/api"
import { failureOf } from "@/lib/failure"
import { auditLogPath } from "@/lib/routes"

import { AUDIT_LOG_PAGE_SIZE, type AuditLogFilters } from "../audit-log-filters"
import { AuditLogView } from "./audit-log-view"

/**
 * The audit log with its reads (scope 04): the first page is the server's,
 * each older one `GET /workspaces/:workspaceId/audit-events` from the last
 * page's cursor. A filter is a new URL (`auditLogPath`), so a filtered view
 * can be shared and survives a reload; the page reads it afresh.
 */
export function AuditLog({
  workspaceId,
  filters,
  invalidFilters,
  initialPage,
  members,
}: {
  workspaceId: string
  filters: AuditLogFilters
  invalidFilters: boolean
  initialPage: CursorPage<AuditEventEntry>
  members: readonly Member[]
}) {
  const router = useRouter()
  const query = useInfiniteQuery({
    queryKey: ["audit-log", workspaceId, filters],
    queryFn: ({ pageParam, signal }) =>
      apiPage<AuditEventEntry>(`/workspaces/${workspaceId}/audit-events`, {
        signal,
        query: filters,
        cursor: pageParam,
        limit: AUDIT_LOG_PAGE_SIZE,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => (last.has_more ? last.next_cursor : undefined),
    initialData: { pages: [initialPage], pageParams: [null] },
    staleTime: 30_000,
  })
  const rows = query.data.pages.flatMap((page) => page.data)

  return (
    <AuditLogView
      rows={rows}
      members={members}
      filters={filters}
      invalidFilters={invalidFilters}
      status={
        rows.length > 0
          ? "ready"
          : query.isError
            ? "failed"
            : query.isRefetching
              ? "loading"
              : "empty"
      }
      failure={
        query.isError && rows.length === 0 ? failureOf(query.error) : null
      }
      hasMore={query.hasNextPage}
      loadingMore={query.isFetchingNextPage}
      moreFailure={
        query.isFetchNextPageError ? problemDetail(query.error) : null
      }
      onFilter={(next) => router.push(auditLogPath(next))}
      onRetry={() => void query.refetch()}
      onLoadMore={() => void query.fetchNextPage()}
    />
  )
}
