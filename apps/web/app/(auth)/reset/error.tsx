"use client"

import { AuthRouteError } from "@/features/auth/components/auth-route-error"

/**
 * `/reset` reads nothing on the server, so it has no `loading.tsx`; this
 * keeps a render failure inside the auth column, as on the other auth pages,
 * rather than on the root's error panel.
 */
export default function RouteError({
  error,
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  return <AuthRouteError error={error} retry={retry} />
}
