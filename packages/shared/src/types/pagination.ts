/**
 * The one list envelope. Every collection endpoint is keyset paged: the
 * client follows `next_cursor` while `has_more`, and a cursor belongs to the
 * query that produced it, so changing a filter starts a new page. Offsets are
 * not offered — rows are written while a list is read, and an offset skips
 * or repeats them.
 *
 * Field names are snake_case because this is the wire shape, not a TypeScript
 * convention; the API serialises it exactly as written here.
 */
export interface CursorPage<T> {
  data: T[]
  /** Pass back as `?cursor=`; null when this is the last page. */
  next_cursor: string | null
  has_more: boolean
  /** Only on endpoints that can count cheaply; never assume it is present. */
  total_count?: number
}

/** The query parameters every paged endpoint accepts. */
export interface PageQuery {
  cursor?: string
  limit?: number
}

/** Newest first, unless an endpoint documents otherwise. */
export type SortDirection = "asc" | "desc"

/** A single object response that carries nothing else. */
export interface Envelope<T> {
  data: T
}

/** Turns a slice of rows into the wire envelope. */
export function toCursorPage<T>(
  data: T[],
  nextCursor: string | null,
  totalCount?: number
): CursorPage<T> {
  const page: CursorPage<T> = {
    data,
    next_cursor: nextCursor,
    has_more: nextCursor !== null,
  }
  return totalCount === undefined ? page : { ...page, total_count: totalCount }
}
