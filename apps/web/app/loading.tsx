import { Skeleton } from "@acme/ui/components/skeleton"

/**
 * The root suspense fallback. Deliberately content-free: route groups ship
 * their own skeletons that match the layout being replaced. A skeleton, not
 * a spinner (scope 10 § Accessibility and UX).
 */
export default function Loading() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className="flex min-h-svh items-center justify-center px-4 py-16"
    >
      <span className="sr-only">Loading</span>
      <div className="w-full max-w-md space-y-4">
        <Skeleton className="h-3 w-24 rounded-sm" />
        <Skeleton className="h-9 w-2/3" />
        <Skeleton className="h-40 w-full rounded-lg" />
      </div>
    </div>
  )
}
