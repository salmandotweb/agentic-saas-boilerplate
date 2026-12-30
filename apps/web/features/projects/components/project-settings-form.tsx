"use client"

import { updateProjectSchema } from "@acme/shared/schemas"
import { Button } from "@acme/ui/components/button"
import { Input } from "@acme/ui/components/input"
import { Textarea } from "@acme/ui/components/textarea"
import { useId, useState } from "react"

import {
  describedBy,
  FieldMessage,
  fieldHintId,
  SettingsField,
  SettingsSection,
} from "@/components/settings-section"
import { FormFailure } from "@/features/auth/components/auth-form"
import { type FieldErrors, schemaErrors } from "@/features/auth/form-errors"

import {
  type ProjectField,
  projectPatch,
  type ProjectValues,
} from "../project-form"

/**
 * Project settings → General (scope 03): name, slug and description,
 * `member` and above. A save sends only what changed and never
 * `archived`, which is the danger zone's. Below `member`, and on an
 * archived Project, which is read-only, the fields read as plain values with
 * the reason.
 */
export function ProjectSettingsForm({
  saved,
  editable,
  readOnlyReason,
  status,
  serverErrors,
  failure,
  notice,
  onSubmit,
}: {
  saved: ProjectValues
  editable: boolean
  /** Why the fields cannot be changed, when they cannot. */
  readOnlyReason: string
  status: "idle" | "saving"
  serverErrors: FieldErrors<ProjectField>
  failure: string | null
  notice: string | null
  onSubmit: (patch: ReturnType<typeof projectPatch>) => void
}) {
  const [values, setValues] = useState<ProjectValues>(saved)
  const [clientErrors, setClientErrors] = useState<FieldErrors<ProjectField>>(
    {}
  )
  const nameId = useId()
  const slugId = useId()
  const descriptionId = useId()
  const saving = status === "saving"
  const errors = { ...serverErrors, ...clientErrors }
  const patch = projectPatch(saved, values)
  const dirty = Object.keys(patch).length > 0

  function set(field: ProjectField, value: string) {
    setValues((current) => ({ ...current, [field]: value }))
  }

  if (!editable) {
    return (
      <SettingsSection title="General" description={readOnlyReason}>
        <SettingsField label="Name">
          <p className="text-sm">{saved.name}</p>
        </SettingsField>
        <SettingsField label="Slug">
          <p className="type-code">{saved.slug}</p>
        </SettingsField>
        <SettingsField label="Description">
          <p className="type-body text-muted-foreground">
            {saved.description || "No description."}
          </p>
        </SettingsField>
      </SettingsSection>
    )
  }

  return (
    <form
      noValidate
      aria-busy={saving}
      onSubmit={(event) => {
        event.preventDefault()
        if (!dirty || saving) return
        const invalid = schemaErrors<ProjectField>(
          updateProjectSchema,
          patch as Record<ProjectField, unknown>
        )
        setClientErrors(invalid ?? {})
        if (!invalid) onSubmit(patch)
      }}
    >
      <SettingsSection
        title="General"
        description="How this project is named and described for everyone in the workspace."
        footer={
          <>
            {notice && !dirty ? (
              <p
                role="status"
                className="mr-auto type-body text-muted-foreground"
              >
                {notice}
              </p>
            ) : null}
            <Button type="submit" size="sm" disabled={!dirty || saving}>
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </>
        }
      >
        {failure ? (
          <div className="pt-4">
            <FormFailure failure={failure} />
          </div>
        ) : null}
        <SettingsField label="Name" htmlFor={nameId}>
          <Input
            id={nameId}
            name="name"
            autoComplete="off"
            value={values.name}
            onChange={(event) => set("name", event.target.value)}
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? `${nameId}-error` : undefined}
          />
          {errors.name ? (
            <FieldMessage id={`${nameId}-error`} error>
              {errors.name}
            </FieldMessage>
          ) : null}
        </SettingsField>
        <SettingsField
          label="Slug"
          htmlFor={slugId}
          description="Changing it breaks no links."
        >
          <Input
            id={slugId}
            name="slug"
            spellCheck={false}
            autoComplete="off"
            className="font-mono"
            value={values.slug}
            onChange={(event) => set("slug", event.target.value)}
            aria-invalid={errors.slug ? true : undefined}
            aria-describedby={describedBy(
              fieldHintId(slugId),
              errors.slug && `${slugId}-error`
            )}
          />
          {errors.slug ? (
            <FieldMessage id={`${slugId}-error`} error>
              {errors.slug}
            </FieldMessage>
          ) : null}
        </SettingsField>
        <SettingsField label="Description" htmlFor={descriptionId}>
          <Textarea
            id={descriptionId}
            name="description"
            rows={3}
            value={values.description}
            onChange={(event) => set("description", event.target.value)}
            aria-invalid={errors.description ? true : undefined}
            aria-describedby={
              errors.description ? `${descriptionId}-error` : undefined
            }
          />
          {errors.description ? (
            <FieldMessage id={`${descriptionId}-error`} error>
              {errors.description}
            </FieldMessage>
          ) : null}
        </SettingsField>
      </SettingsSection>
    </form>
  )
}
