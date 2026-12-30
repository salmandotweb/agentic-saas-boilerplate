"use client"

import { Button } from "@acme/ui/components/button"
import { useState } from "react"

import { AuthCard } from "./auth-card"
import { AuthField, AuthFootnote, AuthLink, FormFailure } from "./auth-form"

type RequestResetFormProps = {
  status: "idle" | "sending" | "sent"
  /**
   * The link the reader followed no longer works; they need a new one. Said
   * until they ask for one: once a request is made, the reason is behind
   * them, "Use a different email" included.
   */
  expired?: boolean
  emailError: string | null
  failure: string | null
  /** The address a link was asked for, said back once it is sent. */
  sentTo?: string | null
  signInHref: string
  onSubmit: (email: string) => void
  /** Back to the form from "Check your email", to fix a mistyped address. */
  onStartOver?: () => void
}

/** Why the form is back after a reset link: the link itself is dead. */
const DEAD_RESET_LINK = "That reset link has expired or was already used."

/**
 * `/reset` without a token, and after a dead reset link — the same form, with
 * one line above it saying why the link did not work. Sent always reads the
 * same, whether or not the address has an account (scope 01): it says back
 * the address that was typed, never whether it has an account.
 */
export function RequestResetForm({
  status,
  expired = false,
  emailError,
  failure,
  sentTo = null,
  signInHref,
  onSubmit,
  onStartOver,
}: RequestResetFormProps) {
  const [email, setEmail] = useState("")

  const backToSignIn = <AuthLink href={signInHref}>Back to sign in</AuthLink>

  if (status === "sent") {
    return (
      <AuthCard title="Check your email">
        <p role="status" className="type-body">
          {sentTo ? (
            <>
              If <span className="font-medium break-words">{sentTo}</span> has
              an account, a reset link is on its way.
            </>
          ) : (
            "If that address has an account, a reset link is on its way."
          )}
        </p>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {backToSignIn}
          {onStartOver ? (
            <AuthLink onClick={onStartOver}>Use a different email</AuthLink>
          ) : null}
        </div>
        <AuthFootnote>Links work for one hour.</AuthFootnote>
      </AuthCard>
    )
  }

  const sending = status === "sending"
  return (
    <AuthCard
      busy={sending}
      title="Reset your password"
      description="We'll email you a link to choose a new password."
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit(email.trim())
        }}
      >
        <FormFailure failure={failure ?? (expired ? DEAD_RESET_LINK : null)} />
        <AuthField
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={setEmail}
          error={emailError}
        />
        <Button type="submit" disabled={sending}>
          {sending ? "Sending…" : "Send reset link"}
        </Button>
      </form>
      {backToSignIn}
    </AuthCard>
  )
}
