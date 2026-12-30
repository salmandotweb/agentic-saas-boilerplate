"use client"

import { useRouter } from "next/navigation"
import { useEffect, useRef } from "react"

import { isApiError } from "@/lib/api"
import {
  AUTH_ROUTES,
  HOME_ROUTE,
  safeNextPath,
  signInUrl,
  VERIFY_EXPIRED_ROUTE,
} from "@/lib/routes"

import {
  useResendVerification,
  useVerifyEmail,
} from "../hooks/use-verify-email"
import { isDeadLink, problemDetail, problemReference } from "../problem"
import {
  type ResendState,
  VerifyEmailView,
  type VerifyLinkState,
  type VerifyReader,
} from "./verify-email-view"

/** The signed-in account as the page read it, or `null` for no session. */
export type VerifyAccount = { email: string; verified: boolean } | null

type VerifyEmailProps = {
  token: string | null
  next: string | null
  /**
   * `?expired=1` (`VERIFY_EXPIRED_ROUTE`): the reader followed a dead link
   * while signed out, and has signed in to get a new one.
   */
  expired?: boolean
  account: VerifyAccount
}

/**
 * Consumes the emailed token once, on arrival, then lands on `next` or the
 * dashboard. The ref keeps a Strict Mode double effect from posting the token
 * twice — the second post would find it used and call a good link dead. A
 * dead link sends a signed-out reader to sign in with `VERIFY_EXPIRED_ROUTE`
 * as `next`, so they come back to the same card — the link no longer works,
 * and here is a new one — rather than to one telling them to open it again.
 */
export function VerifyEmail({
  token,
  next,
  expired = false,
  account,
}: VerifyEmailProps) {
  const router = useRouter()
  const verify = useVerifyEmail()
  const resend = useResendVerification()
  const posted = useRef(false)
  const { mutate: verifyEmail } = verify
  const destination = safeNextPath(next) ?? HOME_ROUTE
  const link = linkState(
    token,
    verify,
    destination,
    account?.verified === true,
    expired
  )
  const signInHref = signInUrl(
    link.status === "expired" ? VERIFY_EXPIRED_ROUTE : AUTH_ROUTES.verify
  )

  useEffect(() => {
    if (!token || posted.current) return
    posted.current = true
    verifyEmail({ token })
  }, [token, verifyEmail])

  useEffect(() => {
    if (verify.isSuccess) router.replace(destination)
  }, [verify.isSuccess, router, destination])

  const reader: VerifyReader =
    account === null
      ? { kind: "signed_out", signInHref }
      : { kind: "signed_in", email: account.email }

  return (
    <VerifyEmailView
      link={link}
      reader={reader}
      resend={resendState(resend, signInHref)}
      onResend={() => resend.mutate()}
      onRetry={() => {
        if (token) verifyEmail({ token })
      }}
    />
  )
}

function linkState(
  token: string | null,
  verify: ReturnType<typeof useVerifyEmail>,
  destination: string,
  alreadyVerified: boolean,
  expired: boolean
): VerifyLinkState {
  // Nothing to check, and nothing to do for an address already confirmed; a
  // reader back from signing in after a dead link is told so again.
  if (!token) {
    if (alreadyVerified) {
      return { status: "already_verified", continueHref: destination }
    }
    return expired ? { status: "expired" } : { status: "no_token" }
  }
  if (verify.isSuccess) return { status: "verified", continueHref: destination }
  if (verify.isError) {
    if (isDeadLink(verify.error)) {
      return alreadyVerified
        ? { status: "already_verified", continueHref: destination }
        : { status: "expired" }
    }
    return {
      status: "failed",
      detail: problemDetail(verify.error),
      reference: problemReference(verify.error),
    }
  }
  return { status: "checking" }
}

/**
 * A `401` here means the session ended after the page read it: the card
 * offered the resend to a signed-in reader, so it says to sign in again.
 */
function resendState(
  resend: ReturnType<typeof useResendVerification>,
  signInHref: string
): ResendState {
  if (resend.isPending) return { status: "sending" }
  if (resend.isSuccess) return { status: "sent" }
  if (resend.isError) {
    return isApiError(resend.error, "unauthenticated")
      ? { status: "signed_out", signInHref }
      : { status: "failed", detail: problemDetail(resend.error) }
  }
  return { status: "idle" }
}
