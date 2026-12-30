"use client"

import type { MemberRole } from "@acme/shared"
import { Button } from "@acme/ui/components/button"
import { PlusIcon } from "lucide-react"
import type { CreateProject } from "@acme/shared/schemas"
import { useQuery } from "@tanstack/react-query"
import { useRouter } from "next/navigation"
import { useRef, useState } from "react"

import { newIdempotencyKey, planLimitOf } from "@/lib/api"
import { roleAllows } from "@/lib/roles"
import { APP_ROUTES } from "@/lib/routes"

import { projectsOptions, useCreateProject } from "../hooks/use-projects"
import { projectFailure, projectFieldErrors } from "../project-form"
import { NewProjectDialog } from "./new-project-dialog"

/** What the dialog knows of the Workspace it creates in, from the envelope. */
type CreateContext = {
  /**
   * The envelope's `limits.projects`: null where the plan has no limit, and
   * left out where the caller has not read it — either way no counter.
   */
  projectLimit?: number | null
  /** The caller's role, which decides the remedy a plan limit names. */
  role?: MemberRole
}

/**
 * `+ New project` (scope 03): the Projects list's primary action, in
 * `primary`, and the top bar's one `highlight` control — the single loudest
 * action on a screen (ADR-008), so nothing else there is highlighted.
 * Offered to `member` and above; the caller leaves it out below.
 */
export function NewProject({
  workspaceId,
  label = "New project",
  variant = "default",
  projectLimit,
  role,
  openOnArrival = false,
}: {
  workspaceId: string
  label?: string
  variant?: "default" | "highlight"
  /**
   * `?create=1` (`NEW_PROJECT_ROUTE`): the dialog is open as the Projects
   * list arrives.
   */
  openOnArrival?: boolean
} & CreateContext) {
  const router = useRouter()
  const [open, setOpen] = useState(openOnArrival)

  return (
    <>
      <Button size="sm" variant={variant} onClick={() => setOpen(true)}>
        <PlusIcon data-icon="inline-start" aria-hidden />
        {label}
      </Button>
      <CreateProjectDialog
        workspaceId={workspaceId}
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          // Closed, the dialog leaves the URL too: a reload does not reopen it.
          if (!next && openOnArrival) router.replace(APP_ROUTES.projects)
        }}
        projectLimit={projectLimit}
        role={role}
      />
    </>
  )
}

/**
 * The new-project dialog with its write: the Projects list opens it from
 * `+ New project`, and the command palette from "New project" wherever the
 * Member is. A created Project joins the list and its overview opens.
 *
 * Where the plan limits active Projects, the dialog counts them against the
 * envelope's `limits.projects` before anything is typed — the count from the
 * cached list of active Projects, read when the dialog opens — and
 * the `403 plan_limit_reached` stays the refusal (scope 06). The web
 * compares, never enforces.
 *
 * Each create carries an `Idempotency-Key`, minted when a body is first
 * submitted: submitting the same body again — after a lost connection or a
 * timeout — repeats it, so a Project that was created is answered again
 * rather than made twice; a changed body, or the dialog opened afresh, gets a
 * key of its own (architecture 04 § Idempotency).
 */
export function CreateProjectDialog({
  workspaceId,
  open,
  onOpenChange,
  onCreated,
  projectLimit,
  role,
}: {
  workspaceId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Once the Project exists, as its overview opens. */
  onCreated?: () => void
} & CreateContext) {
  const create = useCreateProject(workspaceId)
  const sentSlug = create.variables?.body.slug !== undefined
  const limit = planLimitOf(create.error)
  const sent = useRef<{ body: string; key: string } | null>(null)
  const counted = typeof projectLimit === "number"
  const active = useQuery({
    ...projectsOptions(workspaceId),
    enabled: open && counted,
  })

  function keyFor(body: CreateProject): string {
    const serialized = JSON.stringify(body)
    if (sent.current?.body !== serialized) {
      sent.current = { body: serialized, key: newIdempotencyKey() }
    }
    return sent.current.key
  }

  return (
    <NewProjectDialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        if (!next) {
          create.reset()
          sent.current = null
        }
      }}
      status={create.isPending || create.isSuccess ? "creating" : "idle"}
      serverErrors={projectFieldErrors(create.error, sentSlug)}
      failure={projectFailure(create.error, sentSlug)}
      planLimit={limit}
      allowance={
        counted && active.data
          ? { used: active.data.length, limit: projectLimit }
          : null
      }
      // Archiving is `admin` and above (`project:manage`); below that the
      // remedy is someone else's to take.
      canArchive={role === undefined || roleAllows(role, "manageProjects")}
      onSubmit={(body) =>
        create.mutate(
          { body, idempotencyKey: keyFor(body) },
          { onSuccess: onCreated }
        )
      }
    />
  )
}
