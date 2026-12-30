import { Skeleton } from "@acme/ui/components/skeleton"

/**
 * `/ai` while it loads: the page header, the composer card and the newest
 * generations, each at the size the page then draws them, so nothing moves
 * when the list arrives (scope 08's "Form and list skeletons").
 */
export function AiPageSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-8">
      <span role="status" className="sr-only">
        Loading
      </span>
      <div className="flex flex-col gap-3 border-b border-border pb-6">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-4 w-full max-w-xl" />
      </div>
      <div className="rounded-xl border border-border bg-card">
        <div className="flex flex-col gap-2 p-4">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-4 w-36" />
        </div>
        <div className="flex items-end gap-4 border-t border-border px-4 py-3">
          <div className="flex flex-col gap-2">
            <Skeleton className="h-4 w-12" />
            <Skeleton className="h-8 w-44" />
          </div>
          <Skeleton className="ml-auto h-8 w-24" />
        </div>
      </div>
      <div className="flex flex-col gap-4">
        {[0, 1, 2].map((item) => (
          <Skeleton key={item} className="h-40 rounded-xl" />
        ))}
      </div>
    </div>
  )
}
