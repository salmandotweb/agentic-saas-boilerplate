"use client"

import { Button } from "@acme/ui/components/button"
import { cn } from "@acme/ui/lib/utils"

import { failureOf } from "@/lib/failure"

import { SupportLink } from "./support-link"

/**
 * The last resort, `app/error.tsx`: a failure outside every route group's own
 * boundary. `instrumentation.ts` on the server and the digest below are the
 * two ends of the same string: a user reports the reference, we find the
 * logged line — or, for an `ApiError` the browser caught, the API's request
 * id (`failureOf`). "support" is a link that starts the email, with the
 * reference as its subject.
 *
 * A page of its own there, so it is the `<main>` landmark; the gallery shows
 * it `as="div"` inside its own `<main>`.
 */
export function RootError({
  error,
  retry,
  as: Frame = "main",
  className,
}: {
  error: Error & { digest?: string }
  retry: () => void
  as?: "main" | "div"
  className?: string
}) {
  const { reference } = failureOf(error)
  return (
    <Frame
      data-slot="root-error"
      className={cn(
        "flex min-h-svh items-center justify-center px-4 py-16",
        className
      )}
    >
      <section
        role="alert"
        className="w-full max-w-md rounded-lg border border-border bg-card p-8"
      >
        <p className="type-label text-destructive">Something broke</p>
        <h1 className="mt-3 type-h3">This page did not load</h1>
        <p className="mt-3 type-body text-muted-foreground">
          {reference ? (
            <>
              Try again, or send <SupportLink reference={reference} /> the
              reference below.
            </>
          ) : (
            <>
              Try again, or contact <SupportLink /> if it keeps failing.
            </>
          )}
        </p>
        {reference ? (
          <p className="mt-4 type-code break-all text-muted-foreground">
            Reference {reference}
          </p>
        ) : null}
        <Button variant="outline" className="mt-6" onClick={retry}>
          Try again
        </Button>
      </section>
    </Frame>
  )
}
