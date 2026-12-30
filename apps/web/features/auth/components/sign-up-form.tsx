"use client"

import { type Register, registerSchema } from "@acme/shared/schemas"
import { Button } from "@acme/ui/components/button"
import Link from "next/link"
import { useState, type ReactNode } from "react"

import type { LegalLink } from "@/features/legal/content"
import { AUTH_ROUTES } from "@/lib/routes"

import { type FieldErrors, schemaErrors } from "../form-errors"
import { AuthCard } from "./auth-card"
import {
  AuthField,
  AuthFootnote,
  AuthLink,
  FormFailure,
  PASSWORD_RULE,
} from "./auth-form"
import { LegalConsent } from "./legal-consent"

type SignUpField = "name" | "email" | "password"

type SignUpFormProps = {
  status: "idle" | "submitting"
  /** The API's refusals by field: a weak password, an address in use. */
  serverErrors: FieldErrors<SignUpField>
  failure: string | null
  /**
   * The address already has an account (`409`): its sentence is under the
   * email field, with the way to sign in or reset beside it.
   */
  emailInUse?: boolean
  signInHref: string
  resetHref?: string
  onSubmit: (values: Register) => void
  providers?: ReactNode
  /**
   * The visitor came from an invitation and goes back to it once signed up:
   * the card says what the account is for.
   */
  invited?: boolean
  /**
   * The published legal pages, from the page's server read: the card names
   * them in one line under the form, and draws no line while there are none.
   */
  legalLinks?: readonly LegalLink[]
}

/**
 * `/sign-up` (scope 01): a name, an email and a password — the whole of
 * signing up. The password's rules are the API's, which names the field it
 * refuses; the shortest length is said under the field before the first
 * submit, and the shared `registerSchema` catches only what could never work.
 */
export function SignUpForm({
  status,
  serverErrors,
  failure,
  emailInUse = false,
  signInHref,
  resetHref = AUTH_ROUTES.reset,
  onSubmit,
  providers,
  invited = false,
  legalLinks = [],
}: SignUpFormProps) {
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [clientErrors, setClientErrors] = useState<FieldErrors<SignUpField>>({})
  const submitting = status === "submitting"
  const errors = { ...serverErrors, ...clientErrors }

  return (
    <AuthCard
      busy={submitting}
      title="Create your account"
      description={
        invited
          ? "Create an account to accept your invitation."
          : "Your workspace is ready the moment you sign up."
      }
    >
      {providers}
      <form
        method="post"
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          const values = { name: name.trim(), email: email.trim(), password }
          const invalid = schemaErrors(registerSchema, values)
          setClientErrors(invalid ?? {})
          if (!invalid) onSubmit(registerSchema.parse(values))
        }}
      >
        <FormFailure failure={failure} />
        <AuthField
          label="Name"
          name="name"
          type="text"
          autoComplete="name"
          value={name}
          onChange={setName}
          error={errors.name}
        />
        <AuthField
          label="Work email"
          name="email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={setEmail}
          error={errors.email}
          footer={
            emailInUse && !clientErrors.email ? (
              <p className="flex flex-wrap gap-x-4 gap-y-1">
                <AuthLink href={signInHref}>Sign in instead</AuthLink>
                <AuthLink href={resetHref}>Reset password</AuthLink>
              </p>
            ) : null
          }
        />
        <AuthField
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={setPassword}
          error={errors.password}
          description={PASSWORD_RULE}
        />
        <Button type="submit" disabled={submitting}>
          {submitting ? "Creating your account…" : "Create account"}
        </Button>
      </form>
      {/* One line for the whole card: the form and the providers above it. */}
      <LegalConsent links={legalLinks} />
      <AuthFootnote>
        Already have an account?{" "}
        <Link
          href={signInHref}
          className="text-primary underline underline-offset-4"
        >
          Sign in
        </Link>
      </AuthFootnote>
    </AuthCard>
  )
}
