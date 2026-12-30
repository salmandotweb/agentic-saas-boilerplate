"use client"

import { updateWorkspaceSchema } from "@acme/shared/schemas"
import { Button } from "@acme/ui/components/button"
import { Input } from "@acme/ui/components/input"
import { useId, useState } from "react"

import { CopyField } from "@/components/copy-field"
import { FormFailure } from "@/features/auth/components/auth-form"
import { type FieldErrors, schemaErrors } from "@/features/auth/form-errors"
import {
  describedBy,
  FieldMessage,
  fieldHintId,
  SettingsField,
  SettingsSection,
} from "@/components/settings-section"

import {
  type WorkspaceField,
  workspacePatch,
  type WorkspaceValues,
} from "../workspace-form"

/**
 * Settings → General (scope 02): the Workspace's name and slug. The slug
 * identifies the Workspace in the switcher and on invitations, and is never
 * part of a URL (ADR-006), so changing it breaks no link. Below `admin`
 * the two read as plain values: renaming is not offered to a role the API
 * would refuse. A refusal under a field goes once that field is edited, so
 * it never sits under a value it was not about. The Workspace's id sits
 * under them for every role, with a button to copy it: an API request is
 * addressed to it, and nothing else on screen shows it.
 */
export function WorkspaceGeneralForm({
  workspaceId,
  saved,
  editable,
  status,
  serverErrors,
  failure,
  notice,
  onSubmit,
}: {
  /** The Workspace's `ws_` id, which an API request is addressed to. */
  workspaceId: string
  /** The name and slug as the session envelope has them. */
  saved: WorkspaceValues
  editable: boolean
  status: "idle" | "saving"
  serverErrors: FieldErrors<WorkspaceField>
  failure: string | null
  /** What the last save reported. */
  notice: string | null
  onSubmit: (patch: ReturnType<typeof workspacePatch>) => void
}) {
  const [values, setValues] = useState<WorkspaceValues>(saved)
  const [clientErrors, setClientErrors] = useState<FieldErrors<WorkspaceField>>(
    {}
  )
  // The fields edited since the last save was sent: the API's refusal of
  // one is about a value no longer there.
  const [editedSinceSave, setEditedSinceSave] = useState<
    ReadonlySet<WorkspaceField>
  >(new Set())
  const nameId = useId()
  const slugId = useId()
  const workspaceIdId = useId()
  const workspaceIdField = (
    <SettingsField
      label="Workspace ID"
      htmlFor={workspaceIdId}
      description="Use this ID in API requests."
    >
      <CopyField id={workspaceIdId} label="Workspace ID" value={workspaceId} />
    </SettingsField>
  )
  const saving = status === "saving"
  const errors = {
    ...withoutFields(serverErrors, editedSinceSave),
    ...clientErrors,
  }

  function change(field: WorkspaceField, value: string) {
    setValues((current) => ({ ...current, [field]: value }))
    setClientErrors((current) => withoutFields(current, new Set([field])))
    setEditedSinceSave((current) =>
      current.has(field) ? current : new Set(current).add(field)
    )
  }

  const patch = workspacePatch(saved, values)
  const dirty = Object.keys(patch).length > 0

  if (!editable) {
    return (
      <SettingsSection
        title="General"
        description="Only an admin or the owner can change these."
      >
        <SettingsField label="Name">
          <p className="text-sm">{saved.name}</p>
        </SettingsField>
        <SettingsField
          label="Slug"
          description="Shown in the switcher and on invitations."
        >
          <p className="type-code">{saved.slug}</p>
        </SettingsField>
        {workspaceIdField}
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
        const invalid = schemaErrors<WorkspaceField>(
          updateWorkspaceSchema,
          patch as Record<WorkspaceField, unknown>
        )
        setClientErrors(invalid ?? {})
        if (invalid) return
        setEditedSinceSave(new Set())
        onSubmit(patch)
      }}
    >
      <SettingsSection
        title="General"
        description="How this workspace is named for everyone in it."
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
            autoComplete="organization"
            value={values.name}
            onChange={(event) => change("name", event.target.value)}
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
          description="Shown in the switcher and on invitations. No links use it."
        >
          <Input
            id={slugId}
            name="slug"
            spellCheck={false}
            autoComplete="off"
            className="font-mono"
            value={values.slug}
            onChange={(event) => change("slug", event.target.value)}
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
        {workspaceIdField}
      </SettingsSection>
    </form>
  )
}

/** The refusals left once those about the fields named are dropped. */
function withoutFields(
  errors: FieldErrors<WorkspaceField>,
  fields: ReadonlySet<WorkspaceField>
): FieldErrors<WorkspaceField> {
  return Object.fromEntries(
    Object.entries(errors).filter(
      ([field]) => !fields.has(field as WorkspaceField)
    )
  )
}
