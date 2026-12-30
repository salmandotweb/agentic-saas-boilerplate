"use client"

import { AuthRouteError } from "@/features/auth/components/auth-route-error"

export default function RouteError({
  error,
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  return <AuthRouteError error={error} retry={retry} />
}
