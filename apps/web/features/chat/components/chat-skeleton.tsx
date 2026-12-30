import { Skeleton } from "@acme/ui/components/skeleton"

/** The composer card, at the size the page then draws it. */
function ComposerSkeleton() {
  return (
    <div className="rounded-xl border border-border bg-card">
      <div className="flex flex-col gap-2 p-4">
        <Skeleton className="h-4 w-16" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-4 w-36" />
      </div>
      <div className="flex items-end gap-4 border-t border-border px-4 py-3">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-12" />
          <Skeleton className="h-8 w-44" />
        </div>
        <Skeleton className="ml-auto h-8 w-20" />
      </div>
    </div>
  )
}

/**
 * `/chat` while it loads: the page header, the composer card and the
 * conversations' rows, each at the size the page then draws them, so nothing
 * moves when the list arrives (scope 08's "Form and list skeletons").
 */
export function ChatPageSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-8">
      <span role="status" className="sr-only">
        Loading
      </span>
      <div className="flex flex-col gap-3 border-b border-border pb-6">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-8 w-32" />
        <Skeleton className="h-4 w-full max-w-xl" />
      </div>
      <ComposerSkeleton />
      <div className="divide-y divide-border rounded-xl border border-border bg-card">
        {[0, 1, 2, 3].map((row) => (
          <div
            key={row}
            className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex flex-col gap-2">
              <Skeleton className="h-4 w-56" />
              <Skeleton className="h-3 w-40" />
            </div>
            <Skeleton className="h-3 w-24" />
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * `/chat/:conversationId` while it loads: the header with its two actions, a
 * message and its reply twice over, and the composer under them.
 */
export function ConversationSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-8">
      <span role="status" className="sr-only">
        Loading
      </span>
      <div className="flex flex-col gap-4 border-b border-border pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-col gap-3">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-4 w-48" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-7 w-20" />
          <Skeleton className="h-7 w-40" />
        </div>
      </div>
      <div className="flex flex-col gap-6">
        {[0, 1].map((turn) => (
          <div key={turn} className="flex flex-col gap-6">
            <div className="flex flex-col gap-2">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-10 w-full" />
            </div>
            <div className="flex flex-col gap-3">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          </div>
        ))}
      </div>
      <ComposerSkeleton />
    </div>
  )
}
