import { Button, buttonVariants } from "@acme/ui/components/button"
import Link from "next/link"

import { AuthCard } from "./auth-card"

/** Where the emailed verification link stands. */
export type VerifyLinkState =
  | { status: "no_token" }
  | { status: "checking" }
  | { status: "verified"; continueHref: string }
  | { status: "expired" }
  | { status: "already_verified"; continueHref: string }
  | { status: "failed"; detail: string; reference: string | null }

/** Where a request for a fresh link stands. */
export type ResendState =
  | { status: "idle" }
  | { status: "sending" }
  | { status: "sent" }
  | { status: "signed_out"; signInHref: string }
  | { status: "failed"; detail: string }

/**
 * Who is reading. Only a session can ask for a new link, so a visitor with
 * none is sent to sign in instead of offered a resend that cannot work, and
 * a signed-in reader is told which address the link goes to.
 */
export type VerifyReader =
  | { kind: "signed_out"; signInHref: string }
  | { kind: "signed_in"; email: string }

type VerifyEmailViewProps = {
  link: VerifyLinkState
  resend: ResendState
  /** Unknown when absent: the card then offers the resend to anyone. */
  reader?: VerifyReader | undefined
  onResend: () => void
  onRetry: () => void
}

/**
 * `/verify` (scope 01, 16). A link that no longer works is a normal outcome,
 * not an error page: it says so and offers a new link in the same card.
 */
export function VerifyEmailView({
  link,
  resend,
  reader,
  onResend,
  onRetry,
}: VerifyEmailViewProps) {
  switch (link.status) {
    case "checking":
      return (
        <AuthCard
          busy
          title="Checking the link"
          description="One moment while we confirm your email address."
        />
      )

    case "verified":
      return (
        <AuthCard
          title="Email verified"
          description="Your address is confirmed. Taking you to Acme…"
        >
          <Link href={link.continueHref} className={buttonVariants()}>
            Continue
          </Link>
        </AuthCard>
      )

    case "expired":
      return (
        <AuthCard
          title="This link no longer works"
          description="Links work once and expire after a day."
        >
          <NewLinkAction reader={reader} resend={resend} onResend={onResend} />
        </AuthCard>
      )

    case "already_verified":
      return (
        <AuthCard
          title="Email already confirmed"
          description="You're all set. There's nothing more to do."
        >
          <Link href={link.continueHref} className={buttonVariants()}>
            Continue
          </Link>
        </AuthCard>
      )

    case "failed":
      return (
        <AuthCard title="We could not check this link">
          <div role="alert" className="flex flex-col gap-2">
            <p className="type-body text-destructive">{link.detail}</p>
            {link.reference ? (
              <p className="type-code text-muted-foreground">
                Reference {link.reference}
              </p>
            ) : null}
          </div>
          <Button onClick={onRetry}>Try again</Button>
        </AuthCard>
      )

    case "no_token":
      return (
        <AuthCard title="Verify your email" description={noTokenLine(reader)}>
          <NewLinkAction reader={reader} resend={resend} onResend={onResend} />
        </AuthCard>
      )
  }
}

function noTokenLine(reader: VerifyReader | undefined) {
  if (reader?.kind === "signed_in") {
    return (
      <>
        We sent a link to{" "}
        <span className="font-medium break-words text-foreground">
          {reader.email}
        </span>
        . Open it, or send a new one.
      </>
    )
  }
  if (reader?.kind === "signed_out") {
    return "Open the link in the email we sent you."
  }
  return "Open the link we emailed you, or send yourself a new one."
}

/**
 * The API answers a resend the same way for an address that is already
 * confirmed, and sends nothing then, so when the page does not know the
 * address the confirmation promises no more than that.
 */
const RESENT_UNKNOWN =
  "If your address still needs confirming, a new link is on its way."

function NewLinkAction({
  reader,
  resend,
  onResend,
}: {
  reader: VerifyReader | undefined
  resend: ResendState
  onResend: () => void
}) {
  if (reader?.kind === "signed_out") {
    return (
      <Link href={reader.signInHref} className={buttonVariants()}>
        Sign in to get a new link
      </Link>
    )
  }

  const sent = resend.status === "sent"
  const sending = resend.status === "sending"
  return (
    <div aria-busy={sending} className="flex flex-col gap-3">
      {/* Mounted from the start, so the sentence is announced when it
          arrives rather than rendered into a region nobody is watching. */}
      <p role="status" className={sent ? "type-body" : "sr-only"}>
        {sent ? (
          reader ? (
            <>
              New link sent to{" "}
              <span className="font-medium break-words">{reader.email}</span>.
            </>
          ) : (
            RESENT_UNKNOWN
          )
        ) : null}
      </p>
      {resend.status === "signed_out" ? (
        <div className="flex flex-col gap-2">
          <p className="type-body text-muted-foreground">
            Sign in to send yourself a new link.
          </p>
          <Link
            href={resend.signInHref}
            className="type-label text-primary underline-offset-4 hover:underline"
          >
            Sign in
          </Link>
        </div>
      ) : null}
      {resend.status === "failed" ? (
        <p role="alert" className="type-body text-destructive">
          {resend.detail}
        </p>
      ) : null}
      {sent || resend.status === "signed_out" ? null : (
        <Button onClick={onResend} disabled={sending}>
          {sending ? "Sending…" : "Send a new link"}
        </Button>
      )}
    </div>
  )
}
