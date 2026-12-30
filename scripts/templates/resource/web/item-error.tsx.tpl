"use client"

import { RouteError } from "@/components/route-error"

/** One __human__ when its read fails: what did not load, a retry, a reference. */
export default function RouteErrorBoundary({
  error,
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  return <RouteError error={error} retry={retry} what="This __human__" />
}
