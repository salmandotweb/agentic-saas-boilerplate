"use client"

import { Button } from "@acme/ui/components/button"
import { useTransition } from "react"

import { failureOf } from "@/lib/failure"

import { RoleRefusal } from "./role-refusal"
import { SupportLink } from "./support-link"

/**
 * An app route's error boundary, inside the shell (scope 08: a failing route
 * shows its own boundary with a reference). It never guesses at a cause. The
 * reference is the API's request id when the failure is an `ApiError` the
 * browser caught, else the digest `instrumentation.ts` logged — either way
 * the one thing support can look up. A `403 forbidden` is a refusal, not a
 * failure: it names the role the route needs and where to find who can
 * grant it, and offers no retry.
 *
 * A failed read changes nothing, so the copy says so and nothing more: what
 * did not load, try again, and the reference to send support — a link that
 * starts the email with the reference as its subject.
 */
export function RouteError({
  error,
  retry,
  what = "This page",
}: {
  error: Error & { digest?: string }
  retry: () => void
  /** What failed to load, in the reader's words: "The roster". */
  what?: string
}) {
  const { reference, refusal } = failureOf(error)
  const [retrying, startRetry] = useTransition()

  return (
    <section
      role="alert"
      aria-busy={retrying}
      data-slot="route-error"
      className="flex flex-col items-start gap-4 rounded-xl border border-border bg-card p-6 sm:p-8"
    >
      <div className="flex flex-col gap-2">
        <h1 className="type-h3">
          {refusal ? "No access to this page" : `${what} did not load`}
        </h1>
        {refusal ? null : (
          <p className="max-w-prose type-body text-muted-foreground">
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
        )}
      </div>

      {refusal ? <RoleRefusal refusal={refusal} /> : null}

      {reference ? (
        <p className="type-code break-all text-muted-foreground">
          Reference {reference}
        </p>
      ) : null}

      {refusal ? null : (
        <Button
          size="sm"
          disabled={retrying}
          onClick={() => startRetry(() => retry())}
        >
          {retrying ? "Trying again…" : "Try again"}
        </Button>
      )}
    </section>
  )
}
