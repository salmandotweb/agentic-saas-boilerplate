"use client"

import { PASSWORD_MIN_LENGTH } from "@acme/shared/constants/app"
import { Input } from "@acme/ui/components/input"
import { Label } from "@acme/ui/components/label"
import { PasswordInput } from "@acme/ui/components/password-input"
import Link from "next/link"
import type { HTMLInputAutoCompleteAttribute, ReactNode } from "react"
import { useId } from "react"

/**
 * The parts every auth form is built from, so `/sign-in`, `/sign-up` and the
 * reset forms label, describe and announce a field the same way.
 */

/**
 * The password rule a new password must meet, said before the first submit
 * so it does not cost a refusal — on sign-up, a reset and the account's
 * password change alike. The length is the API's own (`PASSWORD_MIN_LENGTH`,
 * which `authConfig` reads), and the rest names its other two refusals
 * (`auth/core/password.ts`); the API's own sentence replaces it when a
 * password is refused.
 */
export const PASSWORD_RULE = `At least ${PASSWORD_MIN_LENGTH} characters. Not your email or a common password.`

type AuthFieldProps = {
  label: string
  name: string
  type: "email" | "password" | "text"
  autoComplete: HTMLInputAutoCompleteAttribute
  value: string
  onChange: (value: string) => void
  /** The sentence under the field when it is refused. */
  error?: string | null | undefined
  /** A quiet line beside the label, such as the way to reset a password. */
  hint?: ReactNode
  /** The rule the field must meet, under it until a refusal replaces it. */
  description?: string | undefined
  /** The way on from a refusal, under its sentence: sign in instead, say. */
  footer?: ReactNode
}

export function AuthField({
  label,
  name,
  type,
  autoComplete,
  value,
  onChange,
  error,
  hint,
  description,
  footer,
}: AuthFieldProps) {
  const id = useId()
  const noteId = useId()
  const note = error || description

  return (
    <div data-slot="auth-field" className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <Label htmlFor={id}>{label}</Label>
        {hint}
      </div>
      {type === "password" ? (
        // With the show/hide toggle, so a password typed on a phone can be
        // checked before it is sent.
        <PasswordInput
          id={id}
          name={name}
          autoComplete={autoComplete}
          spellCheck={false}
          required
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={note ? noteId : undefined}
        />
      ) : (
        <Input
          id={id}
          name={name}
          type={type}
          autoComplete={autoComplete}
          inputMode={type === "email" ? "email" : undefined}
          spellCheck={type === "text" ? undefined : false}
          required
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={note ? noteId : undefined}
        />
      )}
      {note ? (
        <p
          id={noteId}
          className={
            error
              ? "type-body text-destructive"
              : "type-body text-muted-foreground"
          }
        >
          {note}
        </p>
      ) : null}
      {footer}
    </div>
  )
}

/**
 * A refusal that is about no one field, announced where the form starts
 * (scope 08's inventory: "the problem detail above the form").
 */
export function FormFailure({ failure }: { failure: string | null }) {
  if (!failure) return null
  return (
    <p
      role="alert"
      data-slot="form-failure"
      className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 type-body text-destructive"
    >
      {failure}
    </p>
  )
}

/**
 * What happened before the reader arrived, said once where the form starts:
 * "Your account was deleted." A status, not an alert: nothing went wrong.
 */
export function FormNotice({ notice }: { notice: string | null }) {
  if (!notice) return null
  return (
    <p
      role="status"
      data-slot="form-notice"
      className="rounded-lg border border-border bg-muted/40 px-3 py-2 type-body text-foreground"
    >
      {notice}
    </p>
  )
}

/**
 * A quiet way on, in the card's `type-label` link style: "Back to sign in".
 * Pass `href` for a page, or `onClick` for a change inside the card.
 */
export function AuthLink({
  href,
  onClick,
  children,
}: { children: ReactNode } & (
  { href: string; onClick?: never } | { onClick: () => void; href?: never }
)) {
  const className = "type-label text-primary underline-offset-4 hover:underline"
  return href !== undefined ? (
    <Link href={href} className={className}>
      {children}
    </Link>
  ) : (
    <button type="button" onClick={onClick} className={className}>
      {children}
    </button>
  )
}

/** The `type-label` line under a card: the way to the other auth page. */
export function AuthFootnote({ children }: { children: ReactNode }) {
  return (
    <p data-slot="auth-footnote" className="type-label text-muted-foreground">
      {children}
    </p>
  )
}
