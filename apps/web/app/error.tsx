"use client"

import { RootError } from "@/components/root-error"

/**
 * The root error boundary. The panel is `RootError`, which the design-system
 * gallery shows too; the digest it prints is the reference
 * `instrumentation.ts` logged.
 */
export default function RootErrorBoundary({
  error,
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  return <RootError error={error} retry={retry} />
}
