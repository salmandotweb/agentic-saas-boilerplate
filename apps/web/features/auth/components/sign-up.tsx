"use client"

import type { LegalLink } from "@/features/legal/content"
import { isApiError } from "@/lib/api"
import { AUTH_ROUTES, signInUrl } from "@/lib/routes"

import { signUpFailure, signUpFieldErrors } from "../form-errors"
import { useSignUp } from "../hooks/use-sign-in"
import { SignUpForm } from "./sign-up-form"
import { OAuthButtons } from "./oauth-buttons"

/**
 * `/sign-up` as a container. A new account lands on `next` — the invitation
 * it came from, say — or on `/dashboard` inside `<first name>'s workspace`,
 * which the register transaction has already made. Someone sent here by an
 * invitation is told the account is how they accept it. `legalLinks` is
 * the page's read of the published legal pages, which the card names.
 */
export function SignUp({
  next,
  legalLinks,
}: {
  next: string | null
  legalLinks: readonly LegalLink[]
}) {
  const signUp = useSignUp(next)
  return (
    <SignUpForm
      providers={<OAuthButtons next={next} />}
      legalLinks={legalLinks}
      invited={next?.startsWith(`${AUTH_ROUTES.invite}/`) ?? false}
      status={signUp.isPending || signUp.isSuccess ? "submitting" : "idle"}
      serverErrors={signUpFieldErrors(signUp.error)}
      failure={signUpFailure(signUp.error)}
      emailInUse={isApiError(signUp.error, "conflict")}
      signInHref={signInUrl(next)}
      resetHref={AUTH_ROUTES.reset}
      onSubmit={(values) => signUp.mutate(values)}
    />
  )
}
