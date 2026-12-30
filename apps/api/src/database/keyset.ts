import { asc, desc, type SQL, sql } from "drizzle-orm"
import type { PgColumn } from "drizzle-orm/pg-core"

/**
 * Keyset pagination in SQL (architecture 04 § Pagination): a list is ordered
 * by its sort columns with the id last, so the order is total, and the next
 * page is the rows strictly after the last one's values —
 * `(created_at, id) < ($1, $2)` newest first — which an index serves and a
 * concurrent insert cannot shift, as an offset would.
 *
 * Used by repositories only; the cursor that carries the position is
 * `common/http/cursor.ts`'s.
 */
export type KeysetDirection = "asc" | "desc"

/** `ORDER BY` for the sort columns, every one in the same direction. */
export function keysetOrder(
  columns: readonly PgColumn[],
  direction: KeysetDirection
): SQL[] {
  return columns.map((column) =>
    direction === "asc" ? asc(column) : desc(column)
  )
}

/**
 * The rows after `position` in that order, or `undefined` on the first page.
 * Each value is cast to its column's type, so a timestamp's microseconds
 * (read with `keysetTimestamp`) compare exactly.
 */
export function keysetAfter(
  columns: readonly PgColumn[],
  position: readonly (string | number)[] | undefined,
  direction: KeysetDirection
): SQL | undefined {
  if (position === undefined) return undefined
  if (position.length !== columns.length) {
    throw new Error("keyset position does not match its columns")
  }
  const values = columns.map(
    (column, index) => sql`${position[index]}::${sql.raw(column.getSQLType())}`
  )
  const left = sql.join(
    columns.map((column) => sql`${column}`),
    sql`, `
  )
  const right = sql.join(values, sql`, `)
  return direction === "asc"
    ? sql`(${left}) > (${right})`
    : sql`(${left}) < (${right})`
}

/**
 * A `timestamptz` as exact text for a cursor: a JavaScript `Date` keeps
 * milliseconds and Postgres microseconds, so two rows a millisecond apart in
 * the same transaction would otherwise be skipped or repeated.
 */
export function keysetTimestamp(column: PgColumn): SQL<string> {
  return sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`
}

/** Where a page starts: the rows after `after`, at most `take` of them. */
export interface Keyset {
  after: readonly (string | number)[] | undefined
  /** One more than the page, so a following page is known without a count. */
  take: number
}

/** A row read for a page, with its exact sort timestamp for the cursor. */
export type Keyed<Row> = Row & { cursorAt: string }
