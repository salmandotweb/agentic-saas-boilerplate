"use client"

import { updateUserSchema } from "@acme/shared/schemas"
import { Avatar, AvatarFallback, AvatarImage } from "@acme/ui/components/avatar"
import { Button } from "@acme/ui/components/button"
import { Input } from "@acme/ui/components/input"
import { useId, useState } from "react"

import {
  describedBy,
  FieldMessage,
  fieldHintId,
  SettingsField,
  SettingsSection,
} from "@/components/settings-section"
import { SupportLink } from "@/components/support-link"
import { FormFailure } from "@/features/auth/components/auth-form"
import { type FieldErrors, schemaErrors } from "@/features/auth/form-errors"
import { initials } from "@/lib/utils"

import {
  type ProfileField,
  type ProfilePatch,
  profilePatch,
  type ProfileValues,
} from "../account-form"

/**
 * Account → Profile (scope 01): the name every Member sees on the account's
 * work — its projects and audit events — and its avatar, an https image
 * address until an upload exists. The sign-in address is shown, not edited:
 * there is no change-of-address flow, so its line says to ask support.
 * Pure: the save is a callback.
 */
export function ProfileForm({
  saved,
  email,
  status,
  serverErrors,
  failure,
  notice,
  onSubmit,
}: {
  saved: ProfileValues
  email: string
  status: "idle" | "saving"
  serverErrors: FieldErrors<ProfileField>
  failure: string | null
  /** What the last save reported. */
  notice: string | null
  onSubmit: (patch: ProfilePatch) => void
}) {
  const [values, setValues] = useState<ProfileValues>(saved)
  const [clientErrors, setClientErrors] = useState<FieldErrors<ProfileField>>(
    {}
  )
  const nameId = useId()
  const avatarId = useId()
  const saving = status === "saving"
  const errors = { ...serverErrors, ...clientErrors }
  const patch = profilePatch(saved, values)
  const dirty = Object.keys(patch).length > 0
  // Only an address the save would accept is fetched for the preview.
  const typed = values.avatarUrl.trim()
  const preview =
    !errors.avatar_url && typed.startsWith("https://") ? typed : ""

  return (
    <form
      noValidate
      aria-busy={saving}
      onSubmit={(event) => {
        event.preventDefault()
        if (!dirty || saving) return
        const invalid = schemaErrors<ProfileField>(
          updateUserSchema,
          patch as Record<ProfileField, unknown>
        )
        setClientErrors(invalid ?? {})
        if (!invalid) onSubmit(patch)
      }}
    >
      <SettingsSection
        title="Profile"
        description="How you appear to your team."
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
        <SettingsField
          label="Name"
          htmlFor={nameId}
          description="It stays on your work, even if you leave a workspace."
        >
          <Input
            id={nameId}
            name="name"
            autoComplete="name"
            value={values.name}
            onChange={(event) =>
              setValues((current) => ({ ...current, name: event.target.value }))
            }
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={describedBy(
              fieldHintId(nameId),
              errors.name && `${nameId}-error`
            )}
          />
          {errors.name ? (
            <FieldMessage id={`${nameId}-error`} error>
              {errors.name}
            </FieldMessage>
          ) : null}
        </SettingsField>
        <SettingsField
          label="Avatar"
          htmlFor={avatarId}
          description="Paste a link to an image, or leave empty to show your initials."
        >
          <div className="flex items-center gap-3">
            <Avatar size="lg">
              {preview ? <AvatarImage src={preview} alt="" /> : null}
              <AvatarFallback>
                {initials(values.name || saved.name)}
              </AvatarFallback>
            </Avatar>
            <Input
              id={avatarId}
              name="avatar_url"
              type="url"
              inputMode="url"
              autoComplete="photo"
              placeholder="https://…/avatar.png"
              value={values.avatarUrl}
              onChange={(event) =>
                setValues((current) => ({
                  ...current,
                  avatarUrl: event.target.value,
                }))
              }
              aria-invalid={errors.avatar_url ? true : undefined}
              aria-describedby={describedBy(
                fieldHintId(avatarId),
                errors.avatar_url && `${avatarId}-error`
              )}
            />
          </div>
          {errors.avatar_url ? (
            <FieldMessage id={`${avatarId}-error`} error>
              {errors.avatar_url}
            </FieldMessage>
          ) : null}
        </SettingsField>
        <SettingsField
          label="Email"
          description={
            <>
              You sign in with it. To change it,{" "}
              <SupportLink>contact support</SupportLink>.
            </>
          }
        >
          <p className="type-code break-all">{email}</p>
        </SettingsField>
      </SettingsSection>
    </form>
  )
}
