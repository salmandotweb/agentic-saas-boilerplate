"use client"

import { Button } from "@acme/ui/components/button"
import { PasswordInput } from "@acme/ui/components/password-input"
import Link from "next/link"
import { useId, useState } from "react"

import {
  describedBy,
  FieldMessage,
  fieldHintId,
  SettingsField,
  SettingsSection,
} from "@/components/settings-section"
import {
  FormFailure,
  PASSWORD_RULE,
} from "@/features/auth/components/auth-form"
import type { FieldErrors } from "@/features/auth/form-errors"
import { AUTH_ROUTES } from "@/lib/routes"

import type { PasswordField } from "../account-form"

type Values = Record<PasswordField, string>

const EMPTY: Values = { current_password: "", password: "" }

/**
 * Account → Security → Password (scope 01): a new password needs the current
 * one, and setting it signs out every other browser, which the form says
 * before it is pressed. The rules for a new password are the API's
 * (`auth/core/password.ts`), and its sentence lands under the field. A
 * forgotten current password has its way on under the field: the reset
 * page, which works signed in. Pure: the save is a callback; the container
 * remounts it with a new `key` once a change lands, so both fields start
 * empty again.
 */
export function PasswordForm({
  id,
  status,
  serverErrors,
  failure,
  notice,
  onSubmit,
}: {
  /** The section's anchor, which the sessions list links to. */
  id?: string
  status: "idle" | "saving"
  serverErrors: FieldErrors<PasswordField>
  failure: string | null
  notice: string | null
  onSubmit: (values: Values) => void
}) {
  const [values, setValues] = useState<Values>(EMPTY)
  const [clientErrors, setClientErrors] = useState<FieldErrors<PasswordField>>(
    {}
  )
  const currentId = useId()
  const nextId = useId()
  const saving = status === "saving"
  const errors = { ...serverErrors, ...clientErrors }

  function change(field: PasswordField, value: string) {
    setValues((current) => ({ ...current, [field]: value }))
    setClientErrors((current) => ({ ...current, [field]: undefined }))
  }

  return (
    <form
      id={id}
      noValidate
      aria-busy={saving}
      className="scroll-mt-24"
      onSubmit={(event) => {
        event.preventDefault()
        if (saving) return
        const missing: FieldErrors<PasswordField> = {}
        if (!values.current_password) {
          missing.current_password = "Enter your current password."
        }
        if (!values.password) missing.password = "Enter a new password."
        setClientErrors(missing)
        if (Object.keys(missing).length === 0) onSubmit(values)
      }}
    >
      <SettingsSection
        title="Password"
        description="Changing it signs out every other browser."
        footer={
          <>
            {notice ? (
              <p
                role="status"
                className="mr-auto type-body text-muted-foreground"
              >
                {notice}
              </p>
            ) : null}
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? "Changing…" : "Change password"}
            </Button>
          </>
        }
      >
        {failure ? (
          <div className="pt-4">
            <FormFailure failure={failure} />
          </div>
        ) : null}
        <SettingsField label="Current password" htmlFor={currentId}>
          <PasswordInput
            id={currentId}
            name="current_password"
            autoComplete="current-password"
            toggleLabel="Show current password"
            value={values.current_password}
            onChange={(event) => change("current_password", event.target.value)}
            aria-invalid={errors.current_password ? true : undefined}
            aria-describedby={
              errors.current_password ? `${currentId}-error` : undefined
            }
          />
          {errors.current_password ? (
            <FieldMessage id={`${currentId}-error`} error>
              {errors.current_password}
            </FieldMessage>
          ) : null}
          <Link
            href={AUTH_ROUTES.reset}
            className="self-start type-label text-primary underline-offset-4 hover:underline"
          >
            Forgot it, or never set one? Reset by email
          </Link>
        </SettingsField>
        <SettingsField
          label="New password"
          htmlFor={nextId}
          description={PASSWORD_RULE}
        >
          <PasswordInput
            id={nextId}
            name="password"
            autoComplete="new-password"
            toggleLabel="Show new password"
            value={values.password}
            onChange={(event) => change("password", event.target.value)}
            aria-invalid={errors.password ? true : undefined}
            aria-describedby={describedBy(
              fieldHintId(nextId),
              errors.password && `${nextId}-error`
            )}
          />
          {errors.password ? (
            <FieldMessage id={`${nextId}-error`} error>
              {errors.password}
            </FieldMessage>
          ) : null}
        </SettingsField>
      </SettingsSection>
    </form>
  )
}
