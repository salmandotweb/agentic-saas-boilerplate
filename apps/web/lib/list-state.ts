/**
 * Which of its four states a list from a React Query query is in (scope 10:
 * every list specifies its empty, loading and error state). A query that
 * failed with nothing to show is `failed`, never `empty`: "Nothing is
 * waiting on you" over a failed read is a claim the page cannot back.
 * `placeholderData` is shown while a query is pending and dropped when it
 * fails, so it never stands in for an error either. A failed refetch that
 * still holds its last good rows is `ready`, and the list says the rows may
 * be stale.
 */
export type ListState = "loading" | "failed" | "empty" | "ready"

export function listState(query: {
  data: readonly unknown[] | undefined
  isError: boolean
}): ListState {
  if (query.data === undefined) return query.isError ? "failed" : "loading"
  if (query.data.length === 0) return query.isError ? "failed" : "empty"
  return "ready"
}
