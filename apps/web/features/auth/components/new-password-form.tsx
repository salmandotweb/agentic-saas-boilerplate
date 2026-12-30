"use client"

import { Button } from "@acme/ui/components/button"
import { useState } from "react"

import { AuthCard } from "./auth-card"
import { AuthField, FormFailure, PASSWORD_RULE } from "./auth-form"

type NewPasswordFormProps = {
  status: "idle" | "saving"
  passwordError: string | null
  failure: string | null
  onSubmit: (password: string) => void
}

/**
 * `/reset?token=`. The password rules live in the API, which answers a weak
 * password with a sentence; it is shown under the field it is about, in
 * place of the shortest-length rule the field states before the first submit.
 */
export function NewPasswordForm({
  status,
  passwordError,
  failure,
  onSubmit,
}: NewPasswordFormProps) {
  const [password, setPassword] = useState("")
  const saving = status === "saving"

  return (
    <AuthCard
      busy={saving}
      title="Choose a new password"
      description="Saving it signs you in here and signs you out everywhere else."
    >
      {/* `post`, so a submit before hydration never puts the password in
          the address bar. */}
      <form
        method="post"
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit(password)
        }}
      >
        <FormFailure failure={failure} />
        <AuthField
          label="New password"
          name="password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={setPassword}
          error={passwordError}
          description={PASSWORD_RULE}
        />
        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : "Set password and sign in"}
        </Button>
      </form>
    </AuthCard>
  )
}
