"use client"

import { RouteError } from "@/components/route-error"

/** The app shell's error boundary, for any route without one of its own. */
export default function AppError({
  error,
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  return <RouteError error={error} retry={retry} />
}
