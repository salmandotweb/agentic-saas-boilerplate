"use client"

import { type Login, loginSchema } from "@acme/shared/schemas"
import { Button } from "@acme/ui/components/button"
import Link from "next/link"
import { useState, type ReactNode } from "react"

import type { LegalLink } from "@/features/legal/content"

import { type FieldErrors, schemaErrors } from "../form-errors"
import { AuthCard } from "./auth-card"
import { AuthField, AuthFootnote, FormFailure, FormNotice } from "./auth-form"
import { LegalConsent } from "./legal-consent"

type SignInFormProps = {
  status: "idle" | "submitting"
  /**
   * Why the account sent the reader here, said once above the form: "Your
   * account was deleted." A refusal (`failure`) takes its place.
   */
  notice?: string | null
  /** The API's `422` messages, by field. */
  serverErrors: FieldErrors<"email" | "password">
  /** The refusal that belongs to no one field, shown above the form. */
  failure: string | null
  signUpHref: string
  resetHref: string
  onSubmit: (values: Login) => void
  providers?: ReactNode
  /**
   * The published legal pages someone new agrees to when a provider button
   * makes their account from this card. Its container passes none while the
   * card shows no provider button: an email and a password only sign in.
   */
  legalLinks?: readonly LegalLink[]
}

/**
 * `/sign-in` (scope 01): email and password, one primary action, and the way
 * to the other two auth pages. The form is checked against the shared
 * `loginSchema` before it is sent; the API's answer lands on the field it
 * names, or above the form. "Welcome back." greets a returning reader, never
 * one the account just signed out — "Your account was deleted." says what
 * happened in its place.
 */
export function SignInForm({
  status,
  notice = null,
  serverErrors,
  failure,
  signUpHref,
  resetHref,
  onSubmit,
  providers,
  legalLinks = [],
}: SignInFormProps) {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [clientErrors, setClientErrors] = useState<
    FieldErrors<"email" | "password">
  >({})
  const submitting = status === "submitting"
  const errors = { ...serverErrors, ...clientErrors }

  return (
    <AuthCard
      busy={submitting}
      title="Sign in to Acme"
      description={notice ? undefined : "Welcome back."}
    >
      {providers}
      {/* `post`, so a submit before hydration never puts the password in
          the address bar; once hydrated the handler sends it instead. */}
      <form
        method="post"
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          const values = { email: email.trim(), password }
          const invalid = schemaErrors(loginSchema, values)
          setClientErrors(invalid ?? {})
          if (!invalid) onSubmit(loginSchema.parse(values))
        }}
      >
        {failure ? null : <FormNotice notice={notice} />}
        <FormFailure failure={failure} />
        <AuthField
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={setEmail}
          error={errors.email}
        />
        <AuthField
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={setPassword}
          error={errors.password}
          hint={
            <Link
              href={resetHref}
              className="type-label text-primary underline-offset-4 hover:underline"
            >
              Forgot your password?
            </Link>
          }
        />
        <Button type="submit" disabled={submitting}>
          {submitting ? "Signing in…" : "Sign in"}
        </Button>
      </form>
      {/* In the same place as on sign-up, under everything that goes on. */}
      <LegalConsent links={legalLinks} />
      <AuthFootnote>
        New to Acme?{" "}
        <Link
          href={signUpHref}
          className="text-primary underline underline-offset-4"
        >
          Create an account
        </Link>
      </AuthFootnote>
    </AuthCard>
  )
}
