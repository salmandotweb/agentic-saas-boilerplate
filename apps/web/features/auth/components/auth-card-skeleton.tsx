import { Card, CardContent, CardHeader } from "@acme/ui/components/card"
import { Skeleton } from "@acme/ui/components/skeleton"

/**
 * The auth card while its page reads the session or the invitation: the
 * heading, a sentence and `fields` inputs with the action under them, at the
 * sizes the card renders, so nothing jumps when it arrives.
 */
export function AuthCardSkeleton({ fields = 2 }: { fields?: number }) {
  return (
    <Card aria-busy="true" data-slot="auth-card-skeleton">
      <span role="status" className="sr-only">
        Loading
      </span>
      <CardHeader>
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-4 w-full" />
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {Array.from({ length: fields }, (_, field) => (
          <div key={field} className="flex flex-col gap-2">
            <Skeleton className="h-3.5 w-16" />
            <Skeleton className="h-8 w-full" />
          </div>
        ))}
        <Skeleton className="h-8 w-full" />
      </CardContent>
    </Card>
  )
}
