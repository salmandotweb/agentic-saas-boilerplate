"use client"

import type { InvitationPreview } from "@acme/shared"
import { Badge } from "@acme/ui/components/badge"
import { Button, buttonVariants } from "@acme/ui/components/button"
import Link from "next/link"
import type { ReactNode } from "react"

import { humanizeState } from "@/components/formatters"
import { Timestamp, useTimestamp } from "@/components/timestamp"
import { ROLE_SUMMARY } from "@/lib/roles"
import { AUTH_ROUTES } from "@/lib/routes"

import { AuthCard } from "./auth-card"
import { AuthFootnote, FormFailure } from "./auth-form"

/** Who the visitor is, as far as this invitation is concerned. */
export type InviteAccount =
  | { kind: "signed_out"; signInHref: string; signUpHref: string }
  /** Signed in with an address the mask does not rule out. */
  | { kind: "ready"; email: string }
  /** Signed in with an address that is certainly not the invited one. */
  | { kind: "wrong_account"; email: string }

type InviteLandingViewProps = {
  /** `null` for a link `GET /invitations/:token` does not know (`404`). */
  preview: InvitationPreview | null
  account: InviteAccount
  accepting?: boolean
  switching?: boolean
  failure?: string | null
  homeHref: string
  /** The signed-in account's zone, if it chose one; else the browser's. */
  timeZone?: string | null
  onAccept?: () => void
  onSwitchAccount?: () => void
}

/**
 * `/invite/:token` (scope 02, 11): what the link offers — the Workspace, who
 * sent it, the role — before any action, then the one action that answers
 * it, with the address it works for named once, beside that action. A link
 * that no longer works says which way it stopped working and who to ask, in
 * the same card.
 */
export function InviteLandingView({
  preview,
  account,
  accepting = false,
  switching = false,
  failure = null,
  homeHref,
  timeZone = null,
  onAccept,
  onSwitchAccount,
}: InviteLandingViewProps) {
  if (!preview) {
    return (
      <AuthCard
        title="Invitation not found"
        description="Check the link is complete, or ask whoever invited you for a new one."
      >
        <HomeLink account={account} homeHref={homeHref} />
      </AuthCard>
    )
  }

  const workspace = preview.workspace_name
  const inviter = preview.invited_by_name
  const askWho = inviter ?? `an admin of ${workspace}`

  if (preview.state !== "pending") {
    return (
      <AuthCard
        title={CLOSED_TITLE[preview.state]}
        description={closedReason(preview, askWho, account, timeZone)}
      >
        <HomeLink account={account} homeHref={homeHref} />
      </AuthCard>
    )
  }

  return (
    <AuthCard
      busy={accepting || switching}
      title={`Join ${workspace}`}
      description={
        inviter
          ? `${inviter} invited you to join ${workspace}.`
          : `You were invited to join ${workspace}.`
      }
    >
      <dl
        data-slot="invite-role"
        className="flex flex-col gap-1.5 rounded-lg border border-border bg-muted/40 p-3"
      >
        <div className="flex items-center justify-between gap-3">
          <dt className="type-label text-muted-foreground">Role</dt>
          <dd>
            <Badge variant="mono">{humanizeState(preview.role)}</Badge>
          </dd>
        </div>
        <dd className="type-body text-muted-foreground">
          {ROLE_SUMMARY[preview.role]}
        </dd>
      </dl>

      <FormFailure failure={failure} />

      {account.kind === "signed_out" ? (
        <div className="flex flex-col gap-3">
          <p className="type-body text-muted-foreground">
            The invitation works only for{" "}
            <span className="font-medium break-words text-foreground">
              {preview.masked_email}
            </span>
            .
          </p>
          <Link
            href={account.signInHref}
            className={buttonVariants({ variant: "cta" })}
          >
            Sign in to accept
          </Link>
          <Link
            href={account.signUpHref}
            className={buttonVariants({ variant: "cta-outline" })}
          >
            Create an account
          </Link>
        </div>
      ) : null}

      {account.kind === "ready" ? (
        <div className="flex flex-col gap-3">
          <p className="type-body text-muted-foreground">
            You are signed in as{" "}
            <span className="font-medium text-foreground">{account.email}</span>
            .
          </p>
          {/* The title names the workspace already, so the label stays
              short enough for one line whatever the workspace is called. */}
          <Button variant="cta" onClick={onAccept} disabled={accepting}>
            {accepting ? "Joining…" : "Accept invitation"}
          </Button>
        </div>
      ) : null}

      {account.kind === "wrong_account" ? (
        <div className="flex flex-col gap-3">
          <p role="alert" className="type-body">
            This invitation is for{" "}
            <span className="font-medium break-words">
              {preview.masked_email}
            </span>
            . You are signed in as{" "}
            <span className="font-medium break-words">{account.email}</span>.
          </p>
          <Button variant="cta" onClick={onSwitchAccount} disabled={switching}>
            {switching ? "Signing out…" : "Sign in with another account"}
          </Button>
          <HomeLink
            account={account}
            homeHref={homeHref}
            variant="cta-outline"
          />
        </div>
      ) : null}

      <AuthFootnote>
        <LinkExpiry iso={preview.expires_at} timeZone={timeZone} />
      </AuthFootnote>
    </AuthCard>
  )
}

const CLOSED_TITLE: Record<
  Exclude<InvitationPreview["state"], "pending">,
  string
> = {
  revoked: "Invitation withdrawn",
  expired: "Invitation expired",
  accepted: "Invitation already used",
}

/**
 * Why a closed invitation does not work, and who to ask for a new one. A
 * used one is most likely the reader's own, so it says what to do if so —
 * sign in, or nothing at all when they are — and who to ask if not.
 */
function closedReason(
  preview: InvitationPreview,
  askWho: string,
  account: InviteAccount,
  timeZone: string | null
): ReactNode {
  const workspace = preview.workspace_name
  switch (preview.state) {
    case "revoked":
      return `To join ${workspace}, ask ${askWho} for a new one.`
    case "expired":
      return (
        <>
          <LinkExpiry iso={preview.expires_at} timeZone={timeZone} expired />{" "}
          Ask {askWho} for a new one.
        </>
      )
    default:
      return account.kind === "signed_out"
        ? `If that was you, sign in. If not, ask ${askWho} for a new one.`
        : `If that wasn't you, ask ${askWho} for a new one.`
  }
}

/**
 * Out of a dead end: the product when signed in, sign-in when not — without
 * a `next` back to a link that no longer leads anywhere.
 */
function HomeLink({
  account,
  homeHref,
  variant = "outline",
}: {
  account: InviteAccount
  homeHref: string
  /** `cta-outline` beside a `cta`, as the quiet half of the pair. */
  variant?: "outline" | "cta-outline"
}) {
  return account.kind === "signed_out" ? (
    <Link href={AUTH_ROUTES.signIn} className={buttonVariants({ variant })}>
      Sign in
    </Link>
  ) : (
    <Link href={homeHref} className={buttonVariants({ variant })}>
      Go to your dashboard
    </Link>
  )
}

/**
 * When the link stops working, or stopped, as a sentence: "It stopped
 * working 3 hours ago." under a day away, "This link works until 21 Sept."
 * beyond — each phrased whole, and the time a `Timestamp`, whose exact value
 * shows on hover and focus.
 */
function LinkExpiry({
  iso,
  timeZone,
  expired = false,
}: {
  iso: string
  timeZone: string | null
  /** The invitation's own state says so: no clock is read to decide it. */
  expired?: boolean
}) {
  const { relative } = useTimestamp(iso, { timeZone })
  const time = <Timestamp iso={iso} timeZone={timeZone} />
  if (expired) {
    return relative ? (
      <>It stopped working {time}.</>
    ) : (
      <>It stopped working on {time}.</>
    )
  }
  return relative ? (
    <>This link stops working {time}.</>
  ) : (
    <>This link works until {time}.</>
  )
}
