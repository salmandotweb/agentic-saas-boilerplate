import {
  type ListAuditEventsQuery,
  listAuditEventsQuerySchema,
} from "@acme/shared/schemas"

/** The audit log's filters, as its URL carries them (`auditLogPath`). */
export type AuditLogFilters = Pick<
  ListAuditEventsQuery,
  "event" | "actor" | "from" | "to"
>

/** The page size the log reads, first page and every older one alike. */
export const AUDIT_LOG_PAGE_SIZE = 50

/**
 * The filters in a search-params object, checked with the API's own schema
 * before anything is read: a hand-edited or stale link that it would refuse
 * reads as no filter, and `invalid` says so on the page rather than showing
 * the API's `422`. Pagination never rides in the URL.
 */
export function auditLogFilters(
  values: Record<string, string | string[] | undefined>
): { filters: AuditLogFilters; invalid: boolean } {
  const one = (key: string) => {
    const value = values[key]
    return (Array.isArray(value) ? value[0] : value) || undefined
  }
  const parsed = listAuditEventsQuerySchema.safeParse({
    event: one("event"),
    actor: one("actor"),
    from: one("from"),
    to: one("to"),
  })
  if (!parsed.success) return { filters: {}, invalid: true }
  const { event, actor, from, to } = parsed.data
  return { filters: { event, actor, from, to }, invalid: false }
}
