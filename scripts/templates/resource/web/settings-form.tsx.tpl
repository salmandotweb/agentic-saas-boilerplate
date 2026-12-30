"use client"

import { update__Pascal__Schema } from "@acme/shared/schemas"
import { Button } from "@acme/ui/components/button"
import { Input } from "@acme/ui/components/input"
import { useId, useState } from "react"

import {
  FieldMessage,
  SettingsField,
  SettingsSection,
} from "@/components/settings-section"
import { FormFailure } from "@/features/auth/components/auth-form"
import { type FieldErrors, schemaErrors } from "@/features/auth/form-errors"

import {
  type __Pascal__Field,
  __camel__Patch,
  type __Pascal__Values,
} from "../__kebab__-form"

/**
 * A __human__'s name, `member` and above. A save sends only what changed.
 * Below `member` the name reads as a plain value with who can change it.
 */
export function __Pascal__SettingsForm({
  saved,
  editable,
  readOnlyReason,
  status,
  serverErrors,
  failure,
  notice,
  onSubmit,
}: {
  saved: __Pascal__Values
  editable: boolean
  /** Why the name cannot be changed, when it cannot. */
  readOnlyReason: string
  status: "idle" | "saving"
  serverErrors: FieldErrors<__Pascal__Field>
  failure: string | null
  notice: string | null
  onSubmit: (patch: ReturnType<typeof __camel__Patch>) => void
}) {
  const [values, setValues] = useState<__Pascal__Values>(saved)
  const [clientErrors, setClientErrors] = useState<
    FieldErrors<__Pascal__Field>
  >({})
  const nameId = useId()
  const saving = status === "saving"
  const errors = { ...serverErrors, ...clientErrors }
  const patch = __camel__Patch(saved, values)
  const dirty = Object.keys(patch).length > 0

  if (!editable) {
    return (
      <SettingsSection title="General" description={readOnlyReason}>
        <SettingsField label="Name">
          <p className="text-sm">{saved.name}</p>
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
        const invalid = schemaErrors<__Pascal__Field>(
          update__Pascal__Schema,
          patch as Record<__Pascal__Field, unknown>
        )
        setClientErrors(invalid ?? {})
        if (!invalid) onSubmit(patch)
      }}
    >
      <SettingsSection
        title="General"
        description="What this __human__ is called for everyone in the workspace."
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
            onChange={(event) => setValues({ name: event.target.value })}
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? `${nameId}-error` : undefined}
          />
          {errors.name ? (
            <FieldMessage id={`${nameId}-error`} error>
              {errors.name}
            </FieldMessage>
          ) : null}
        </SettingsField>
      </SettingsSection>
    </form>
  )
}
