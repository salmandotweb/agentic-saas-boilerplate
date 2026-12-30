"use client"

import { Button } from "@acme/ui/components/button"
import { cn } from "@acme/ui/lib/utils"
import { useRouter } from "next/navigation"
import { useTransition } from "react"

import type { Failure } from "@/lib/failure"

import { RoleRefusal } from "./role-refusal"

/**
 * One panel of a page that did not load, in the panel's place (scope 08's
 * inventory: the dashboard's per-panel retry). The rest of the page stands;
 * this says what failed and that nothing else did, gives the reference to
 * quote, and tries that panel again. A refusal is not retried — asking again
 * with the same role is refused again — so it names the role and where to
 * find who can grant it instead.
 */
export function PanelError({
  what,
  failure,
  retrying = false,
  onRetry,
  className,
}: {
  /** The panel, as its reader calls it: "Getting started", "Recent projects". */
  what: string
  failure: Failure
  retrying?: boolean
  onRetry: () => void
  className?: string
}) {
  const { reference, refusal } = failure
  return (
    <div
      role="alert"
      aria-busy={retrying}
      data-slot="panel-error"
      className={cn(
        "flex flex-col items-start gap-3 rounded-xl border border-border bg-card p-5",
        className
      )}
    >
      <p className="text-sm font-medium text-foreground">
        {refusal ? "No access to this section" : `${what} did not load`}
      </p>
      {refusal ? (
        <RoleRefusal refusal={refusal} />
      ) : (
        <p className="max-w-prose type-body text-muted-foreground">
          The rest of the page still works.
        </p>
      )}
      {reference ? (
        <p className="type-code break-all text-muted-foreground">
          Reference {reference}
        </p>
      ) : null}
      {refusal ? null : (
        <Button
          variant="outline"
          size="sm"
          disabled={retrying}
          onClick={onRetry}
        >
          {retrying ? "Trying again…" : "Try again"}
        </Button>
      )}
    </div>
  )
}

/**
 * `PanelError` for a panel a Server Component read (`readPanel`): trying
 * again refreshes the route, which runs the panel's read again and leaves
 * everything on the client — an open dialog, a draft — where it was.
 */
export function ServerPanelError({
  what,
  failure,
  className,
}: {
  what: string
  failure: Failure
  className?: string
}) {
  const router = useRouter()
  const [retrying, startRetry] = useTransition()
  return (
    <PanelError
      what={what}
      failure={failure}
      retrying={retrying}
      onRetry={() => startRetry(() => router.refresh())}
      className={className}
    />
  )
}
