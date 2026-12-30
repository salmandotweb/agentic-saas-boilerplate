"use client"

import { slugify } from "@acme/shared/constants/slugs"
import { type CreateProject, createProjectSchema } from "@acme/shared/schemas"
import type { PlanLimitReached } from "@acme/shared/types/problem"
import { Button } from "@acme/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@acme/ui/components/dialog"
import { Input } from "@acme/ui/components/input"
import { Label } from "@acme/ui/components/label"
import { Textarea } from "@acme/ui/components/textarea"
import { useId, useState } from "react"

import { PlanLimitNotice } from "@/components/plan-limit-notice"
import { FieldMessage } from "@/components/settings-section"
import { FormFailure } from "@/features/auth/components/auth-form"
import { type FieldErrors, schemaErrors } from "@/features/auth/form-errors"
import { whoMay } from "@/lib/roles"

import {
  createProjectBody,
  type ProjectField,
  type ProjectValues,
} from "../project-form"

/** Active Projects held against the plan's limit, before anything is typed. */
export type ProjectAllowance = { used: number; limit: number }

/**
 * What frees a slot, said to whoever reads it: archiving is `admin` and
 * above (`project:manage`), so below that it is someone else's to do.
 */
export function projectLimitRemedy(canArchive: boolean): string {
  return canArchive
    ? "Archive a project you have finished with to free a slot."
    : `Ask ${whoMay("manageProjects")} to archive a project you have finished with.`
}

/**
 * The new-project dialog (scope 03): a name, the slug derived from it until
 * it is edited, and a description — only the name is needed. Where the
 * plan limits active Projects, the count shows under the title before
 * anything is typed, with the remedy once none is left. A `403 plan_limit_reached` shows inline,
 * naming the limit and the plan that lifts it (scope 06), never as a modal
 * of its own.
 */
export function NewProjectDialog({
  open,
  onOpenChange,
  status,
  serverErrors,
  failure,
  planLimit,
  allowance = null,
  canArchive = true,
  onSubmit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  status: "idle" | "creating"
  serverErrors: FieldErrors<ProjectField>
  failure: string | null
  /** The refusal past the plan's active Projects, and its sentence. */
  planLimit: PlanLimitReached | null
  /** The count against the envelope's limit; null where there is none. */
  allowance?: ProjectAllowance | null
  /** Whether the reader may archive a Project to free a slot. */
  canArchive?: boolean
  onSubmit: (body: CreateProject) => void
}) {
  const creating = status === "creating"
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!creating) onOpenChange(next)
      }}
    >
      <DialogContent className="sm:max-w-lg">
        {/* Mounted only while open, so a closed dialog forgets its draft. */}
        <NewProjectForm
          creating={creating}
          serverErrors={serverErrors}
          failure={failure}
          planLimit={planLimit}
          allowance={allowance}
          remedy={projectLimitRemedy(canArchive)}
          onSubmit={onSubmit}
          onCancel={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function NewProjectForm({
  creating,
  serverErrors,
  failure,
  planLimit,
  allowance,
  remedy,
  onSubmit,
  onCancel,
}: {
  creating: boolean
  serverErrors: FieldErrors<ProjectField>
  failure: string | null
  planLimit: PlanLimitReached | null
  allowance: ProjectAllowance | null
  remedy: string
  onSubmit: (body: CreateProject) => void
  onCancel: () => void
}) {
  const [values, setValues] = useState<ProjectValues>({
    name: "",
    slug: "",
    description: "",
  })
  // The slug follows the name until someone types in it.
  const [slugEdited, setSlugEdited] = useState(false)
  const [clientErrors, setClientErrors] = useState<FieldErrors<ProjectField>>(
    {}
  )
  const nameId = useId()
  const slugId = useId()
  const descriptionId = useId()
  const errors = { ...serverErrors, ...clientErrors }

  function set(field: ProjectField, value: string) {
    setValues((current) => ({ ...current, [field]: value }))
  }

  return (
    <form
      noValidate
      aria-busy={creating}
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (creating) return
        const body = createProjectBody(values)
        const invalid = schemaErrors<ProjectField>(
          createProjectSchema,
          body as Record<ProjectField, unknown>
        )
        setClientErrors(invalid ?? {})
        if (!invalid) onSubmit(body)
      }}
    >
      <DialogHeader>
        <DialogTitle>New project</DialogTitle>
        <DialogDescription>
          Only a name is needed. You can change the rest later.
        </DialogDescription>
      </DialogHeader>

      {/* The refusal's notice carries the same count, so it replaces this. */}
      {allowance && !planLimit ? (
        <div className="flex flex-col gap-1">
          <p
            data-slot="project-counter"
            className="type-label text-muted-foreground"
          >
            <span data-numeric>
              {allowance.used} of {allowance.limit}
            </span>{" "}
            active projects
          </p>
          {allowance.used >= allowance.limit ? (
            <p className="type-body text-muted-foreground">{remedy}</p>
          ) : null}
        </div>
      ) : null}

      <FormFailure failure={failure} />
      {planLimit ? <PlanLimitNotice limit={planLimit} remedy={remedy} /> : null}

      <div className="flex flex-col gap-2">
        <Label htmlFor={nameId}>Name</Label>
        <Input
          id={nameId}
          name="name"
          autoComplete="off"
          value={values.name}
          disabled={creating}
          onChange={(event) => {
            const name = event.target.value
            setValues((current) => ({
              ...current,
              name,
              slug: slugEdited ? current.slug : slugify(name, ""),
            }))
          }}
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={errors.name ? `${nameId}-error` : undefined}
        />
        {errors.name ? (
          <FieldMessage id={`${nameId}-error`} error>
            {errors.name}
          </FieldMessage>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={slugId}>Slug</Label>
        <Input
          id={slugId}
          name="slug"
          spellCheck={false}
          autoComplete="off"
          className="font-mono"
          value={values.slug}
          disabled={creating}
          onChange={(event) => {
            setSlugEdited(true)
            set("slug", event.target.value)
          }}
          aria-invalid={errors.slug ? true : undefined}
          aria-describedby={`${slugId}-hint`}
        />
        {errors.slug ? (
          <FieldMessage id={`${slugId}-hint`} error>
            {errors.slug}
          </FieldMessage>
        ) : (
          <FieldMessage id={`${slugId}-hint`}>
            {slugEdited
              ? "Lowercase letters, numbers and hyphens."
              : "Filled in from the name."}
          </FieldMessage>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={descriptionId}>Description</Label>
        <Textarea
          id={descriptionId}
          name="description"
          rows={2}
          value={values.description}
          disabled={creating}
          onChange={(event) => set("description", event.target.value)}
          aria-invalid={errors.description ? true : undefined}
        />
        {errors.description ? (
          <FieldMessage error>{errors.description}</FieldMessage>
        ) : null}
      </div>

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={creating}
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={creating}>
          {creating ? "Creating…" : "Create project"}
        </Button>
      </DialogFooter>
    </form>
  )
}
