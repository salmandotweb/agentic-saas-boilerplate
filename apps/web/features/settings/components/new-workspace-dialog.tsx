"use client"

import { slugify } from "@acme/shared/constants/slugs"
import {
  type CreateWorkspace,
  createWorkspaceSchema,
} from "@acme/shared/schemas"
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
import { useId, useState } from "react"

import { FieldMessage } from "@/components/settings-section"
import { FormFailure } from "@/features/auth/components/auth-form"
import { type FieldErrors, schemaErrors } from "@/features/auth/form-errors"

import {
  createWorkspaceBody,
  type WorkspaceField,
  type WorkspaceValues,
} from "../workspace-form"

/**
 * "Create workspace", from the top-bar switcher (scope 02): a name, and the
 * slug derived from it until it is edited; the dialog asks for nothing
 * else. The caller becomes its `owner`, and the switch to it happens once it
 * exists. A slug filled in from the name is a suggestion: the API
 * gives a taken or reserved one its first free number (`createWorkspaceBody`
 * leaves it out), so the hint says so until the slug is typed in.
 */
export function NewWorkspaceDialog({
  open,
  onOpenChange,
  status,
  serverErrors,
  failure,
  onSubmit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  status: "idle" | "creating"
  serverErrors: FieldErrors<WorkspaceField>
  failure: string | null
  onSubmit: (body: CreateWorkspace) => void
}) {
  const creating = status === "creating"
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!creating) onOpenChange(next)
      }}
    >
      <DialogContent className="sm:max-w-md">
        {/* Mounted only while open, so a closed dialog forgets its draft. */}
        <NewWorkspaceForm
          creating={creating}
          serverErrors={serverErrors}
          failure={failure}
          onSubmit={onSubmit}
          onCancel={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function NewWorkspaceForm({
  creating,
  serverErrors,
  failure,
  onSubmit,
  onCancel,
}: {
  creating: boolean
  serverErrors: FieldErrors<WorkspaceField>
  failure: string | null
  onSubmit: (body: CreateWorkspace) => void
  onCancel: () => void
}) {
  const [values, setValues] = useState<WorkspaceValues>({ name: "", slug: "" })
  // The slug follows the name until someone types in it.
  const [slugEdited, setSlugEdited] = useState(false)
  const [clientErrors, setClientErrors] = useState<FieldErrors<WorkspaceField>>(
    {}
  )
  const nameId = useId()
  const slugId = useId()
  const errors = { ...serverErrors, ...clientErrors }

  return (
    <form
      noValidate
      aria-busy={creating}
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (creating) return
        const body = createWorkspaceBody(values, slugEdited)
        const invalid = schemaErrors<WorkspaceField>(
          createWorkspaceSchema,
          body as Record<WorkspaceField, unknown>
        )
        setClientErrors(invalid ?? {})
        if (!invalid) onSubmit(body)
      }}
    >
      <DialogHeader>
        <DialogTitle>Create workspace</DialogTitle>
        <DialogDescription>
          A separate space for another team, with its own members and projects.
        </DialogDescription>
      </DialogHeader>

      <FormFailure failure={failure} />

      <div className="flex flex-col gap-2">
        <Label htmlFor={nameId}>Name</Label>
        <Input
          id={nameId}
          name="name"
          autoComplete="organization"
          value={values.name}
          disabled={creating}
          onChange={(event) => {
            const name = event.target.value
            setValues((current) => ({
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
            const slug = event.target.value
            setValues((current) => ({ ...current, slug }))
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
              ? "Shown in the switcher and on invitations."
              : "Filled in from the name; we add a number if it's taken."}
          </FieldMessage>
        )}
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
          {creating ? "Creating…" : "Create workspace"}
        </Button>
      </DialogFooter>
    </form>
  )
}
