"use client"

import { Button } from "@acme/ui/components/button"
import { useTransition } from "react"

import { SupportLink } from "@/components/support-link"
import { failureOf } from "@/lib/failure"

import { AuthCard } from "./auth-card"

/**
 * An auth page's error boundary, inside the `(auth)` column. Like the app's
 * `RouteError` it never guesses at a cause: the boundary catches a render
 * failure as well as an API that did not answer, and `/reset` reads nothing
 * from the server at all. It says what the reader can rely on — nothing was
 * signed in, accepted or changed — and, with a reference, to send it to
 * support, a link that starts the email with it as the subject: the digest
 * `instrumentation.ts` logs. Try again holds while the page renders again.
 */
export function AuthRouteError({
  error,
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  const { reference } = failureOf(error)
  const [retrying, startRetry] = useTransition()
  return (
    <AuthCard title="This page did not load" busy={retrying}>
      <div role="alert" className="flex flex-col gap-2">
        <p className="type-body text-muted-foreground">
          {reference ? (
            <>
              Nothing was changed. Try again, or send{" "}
              <SupportLink reference={reference} /> the reference below.
            </>
          ) : (
            <>
              Nothing was changed. Try again, or contact <SupportLink /> if it
              keeps failing.
            </>
          )}
        </p>
        {reference ? (
          <p className="type-code break-all text-muted-foreground">
            Reference {reference}
          </p>
        ) : null}
      </div>
      <Button disabled={retrying} onClick={() => startRetry(() => retry())}>
        {retrying ? "Trying again…" : "Try again"}
      </Button>
    </AuthCard>
  )
}
