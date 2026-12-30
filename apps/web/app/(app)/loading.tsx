import { Skeleton } from "@acme/ui/components/skeleton"

/**
 * The shell is already painted by `layout.tsx`, so this only stands in for the
 * content column: a header block and a grid of tiles, at the sizes the real
 * pages use, so nothing jumps when the data arrives.
 */
export default function AppLoading() {
  return (
    <div aria-busy className="flex flex-col gap-10">
      <div className="flex flex-col gap-3 border-b border-border pb-6">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-full max-w-xl" />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((tile) => (
          <Skeleton key={tile} className="h-28 rounded-xl" />
        ))}
      </div>

      <Skeleton className="h-64 rounded-xl" />
    </div>
  )
}
