"use client"

import type { InvitationPreview } from "@acme/shared"
import { useRouter } from "next/navigation"
import { useState } from "react"

import { isApiError } from "@/lib/api"
import { HOME_ROUTE, invitePath, signInUrl, signUpUrl } from "@/lib/routes"

import { useAcceptInvitation } from "../hooks/use-invitation"
import { useSignOut } from "../hooks/use-sign-in"
import { mayBeInvitedAddress } from "../invitation"
import { problemDetail } from "../problem"
import { type InviteAccount, InviteLandingView } from "./invite-landing-view"

type InviteLandingProps = {
  token: string
  preview: InvitationPreview | null
  /** The signed-in User's address, or `null` for a visitor with no session. */
  email: string | null
  /** The signed-in account's chosen zone; the browser's when `null`. */
  timeZone?: string | null
}

/**
 * `/invite/:token` as a container. The page read the invitation and the
 * session on the server; this owns the two writes the landing can make —
 * accepting, and signing out to come back with the invited address.
 */
export function InviteLanding({
  token,
  preview,
  email,
  timeZone = null,
}: InviteLandingProps) {
  const router = useRouter()
  const accept = useAcceptInvitation(token)
  const signOut = useSignOut()
  // The API's `403` is the one certain answer about the address, and it
  // outranks the mask.
  const [refused, setRefused] = useState(false)
  const here = invitePath(token)

  const account: InviteAccount =
    email === null
      ? {
          kind: "signed_out",
          signInHref: signInUrl(here),
          signUpHref: signUpUrl(here),
        }
      : refused ||
          (preview !== null &&
            !mayBeInvitedAddress(email, preview.masked_email))
        ? { kind: "wrong_account", email }
        : { kind: "ready", email }

  return (
    <InviteLandingView
      preview={preview}
      account={account}
      accepting={accept.isPending || accept.isSuccess}
      switching={signOut.isPending || signOut.isSuccess}
      failure={failureOf(accept.error) ?? failureOf(signOut.error)}
      homeHref={HOME_ROUTE}
      timeZone={timeZone}
      onAccept={() =>
        accept.mutate(undefined, {
          onError: (error) => {
            if (isApiError(error, "forbidden")) setRefused(true)
            // Revoked, used or expired since the page was read: read it
            // again, so the card names which.
            if (isApiError(error, "not_found")) router.refresh()
          },
        })
      }
      onSwitchAccount={() => signOut.mutate(signInUrl(here))}
    />
  )
}

/**
 * What goes above the actions. A `403` changes the card to the wrong-account
 * state instead, which says more than the refusal's sentence.
 */
function failureOf(error: unknown): string | null {
  if (!error || isApiError(error, "forbidden")) return null
  if (isApiError(error, "not_found")) {
    return "This invitation is no longer open."
  }
  return problemDetail(error)
}
