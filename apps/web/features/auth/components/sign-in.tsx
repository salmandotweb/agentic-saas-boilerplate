"use client"

import { useEffect } from "react"

import type { LegalLink } from "@/features/legal/content"
import { AUTH_ROUTES, signUpUrl } from "@/lib/routes"

import { serverFieldErrors, signInFailure } from "../form-errors"
import { useSignIn } from "../hooks/use-sign-in"
import { clearSignedOut } from "../signed-out"
import { SignInForm } from "./sign-in-form"
import { OAuthButtons, useOffersProvider } from "./oauth-buttons"

/**
 * `/sign-in` as a container: the mutation, and where its answer goes. `next`
 * has already been read from the URL by the page and is checked again by
 * `nextOrHome` before anything navigates to it; `notice` is why the account
 * sent the reader here, if it did — said once: the mark it was read from is
 * forgotten as the card says it, so a reload says nothing.
 *
 * `legalLinks` is the page's read of the published legal pages. Signing in
 * with an email and a password makes no account, but a provider button
 * does for someone new, so the card names the pages only while it shows one.
 */
export function SignIn({
  next,
  notice = null,
  legalLinks,
}: {
  next: string | null
  notice?: string | null
  legalLinks: readonly LegalLink[]
}) {
  const signIn = useSignIn(next)
  const offersProvider = useOffersProvider()
  useEffect(() => {
    if (notice) clearSignedOut()
  }, [notice])
  return (
    <SignInForm
      providers={<OAuthButtons next={next} />}
      legalLinks={offersProvider ? legalLinks : []}
      notice={notice}
      status={signIn.isPending || signIn.isSuccess ? "submitting" : "idle"}
      serverErrors={serverFieldErrors(signIn.error, ["email", "password"])}
      failure={signInFailure(signIn.error)}
      signUpHref={signUpUrl(next)}
      resetHref={AUTH_ROUTES.reset}
      onSubmit={(values) => signIn.mutate(values)}
    />
  )
}
