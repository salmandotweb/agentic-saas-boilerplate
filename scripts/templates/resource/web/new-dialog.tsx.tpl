"use client"

import {
  type Create__Pascal__,
  create__Pascal__Schema,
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
  create__Pascal__Body,
  type __Pascal__Field,
  type __Pascal__Values,
} from "../__kebab__-form"

/**
 * The new-__human__ dialog: a name, which is all one needs. A refusal about
 * the name shows under it, and one about no field above the form.
 */
export function New__Pascal__Dialog({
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
  serverErrors: FieldErrors<__Pascal__Field>
  failure: string | null
  onSubmit: (body: Create__Pascal__) => void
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
        <New__Pascal__Form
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

function New__Pascal__Form({
  creating,
  serverErrors,
  failure,
  onSubmit,
  onCancel,
}: {
  creating: boolean
  serverErrors: FieldErrors<__Pascal__Field>
  failure: string | null
  onSubmit: (body: Create__Pascal__) => void
  onCancel: () => void
}) {
  const [values, setValues] = useState<__Pascal__Values>({ name: "" })
  const [clientErrors, setClientErrors] = useState<
    FieldErrors<__Pascal__Field>
  >({})
  const nameId = useId()
  const errors = { ...serverErrors, ...clientErrors }

  return (
    <form
      noValidate
      aria-busy={creating}
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (creating) return
        const body = create__Pascal__Body(values)
        const invalid = schemaErrors<__Pascal__Field>(
          create__Pascal__Schema,
          body as Record<__Pascal__Field, unknown>
        )
        setClientErrors(invalid ?? {})
        if (!invalid) onSubmit(body)
      }}
    >
      <DialogHeader>
        <DialogTitle>New __human__</DialogTitle>
        <DialogDescription>
          Give it a name. You can rename it later.
        </DialogDescription>
      </DialogHeader>

      <FormFailure failure={failure} />

      <div className="flex flex-col gap-2">
        <Label htmlFor={nameId}>Name</Label>
        <Input
          id={nameId}
          name="name"
          autoComplete="off"
          value={values.name}
          disabled={creating}
          onChange={(event) => setValues({ name: event.target.value })}
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={errors.name ? `${nameId}-error` : undefined}
        />
        {errors.name ? (
          <FieldMessage id={`${nameId}-error`} error>
            {errors.name}
          </FieldMessage>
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
          {creating ? "Creating…" : "Create __human__"}
        </Button>
      </DialogFooter>
    </form>
  )
}
