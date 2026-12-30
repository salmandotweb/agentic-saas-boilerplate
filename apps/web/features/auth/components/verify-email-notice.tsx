"use client"

import type { User } from "@acme/shared"
import { Button } from "@acme/ui/components/button"
import { MailIcon } from "lucide-react"

import { useResendVerification } from "../hooks/use-verify-email"
import { problemDetail } from "../problem"

export type VerifyNoticeStatus =
  | { status: "idle" }
  | { status: "sending" }
  | { status: "sent" }
  | { status: "failed"; detail: string }

type VerifyEmailNoticeViewProps = {
  email: string
  resend: VerifyNoticeStatus
  onResend: () => void
}

/**
 * The shell's one-line notice while `email_verified_at` is null (scope 01):
 * an unverified account may work but may not invite anyone (`403
 * email_unverified`), and this is how it finds out, on every app page, with
 * the way to get a new link beside it.
 */
export function VerifyEmailNoticeView({
  email,
  resend,
  onResend,
}: VerifyEmailNoticeViewProps) {
  const sending = resend.status === "sending"
  return (
    <section
      aria-label="Email verification"
      aria-busy={sending}
      data-slot="verify-email-notice"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-muted/60 px-4 py-2 text-sm sm:px-6"
    >
      <MailIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <p className="min-w-0 flex-1">
        Confirm <span className="font-medium break-words">{email}</span> to
        invite teammates.
      </p>
      {/* Mounted from the start, so the outcome is announced when it lands. */}
      <p role="status" className={resend.status === "sent" ? "" : "sr-only"}>
        {resend.status === "sent" ? "New link sent." : ""}
      </p>
      {resend.status === "failed" ? (
        <p role="alert" className="text-destructive">
          {resend.detail}
        </p>
      ) : null}
      {resend.status === "sent" ? null : (
        <Button variant="link" size="sm" onClick={onResend} disabled={sending}>
          {sending ? "Sending…" : "Resend link"}
        </Button>
      )}
    </section>
  )
}

/**
 * The notice with its `POST /auth/verify/resend`, for the envelope's user:
 * nothing at all once `email_verified_at` is set, which the layout reads
 * afresh after the emailed link lands the browser back in the app.
 */
export function VerifyEmailNotice({
  user,
}: {
  user: Pick<User, "email" | "email_verified_at">
}) {
  if (user.email_verified_at !== null) return null
  return <UnverifiedNotice email={user.email} />
}

function UnverifiedNotice({ email }: { email: string }) {
  const resend = useResendVerification({ signedOutIsAnAnswer: false })
  const status: VerifyNoticeStatus = resend.isPending
    ? { status: "sending" }
    : resend.isSuccess
      ? { status: "sent" }
      : resend.isError
        ? { status: "failed", detail: problemDetail(resend.error) }
        : { status: "idle" }

  return (
    <VerifyEmailNoticeView
      email={email}
      resend={status}
      onResend={() => resend.mutate()}
    />
  )
}
