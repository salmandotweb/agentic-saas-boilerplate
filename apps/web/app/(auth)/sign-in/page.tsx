import type { Metadata } from "next"
import { cookies } from "next/headers"
import { redirect } from "next/navigation"

import { SignIn } from "@/features/auth/components/sign-in"
import {
  sessionEndedNotice,
  signedOutNotice,
  singleParam,
} from "@/features/auth/search-params"
import { SIGNED_OUT_COOKIE } from "@/features/auth/signed-out"
import { publishedLegalLinks } from "@/features/legal/documents"
import { nextOrHome, safeNextPath } from "@/lib/routes"
import { hasLiveSession, holdsEndedSession } from "@/lib/session"

export const metadata: Metadata = { title: "Sign in" }

type SignInPageProps = {
  searchParams: Promise<{
    next?: string | string[]
    left?: string | string[]
    oauth?: string | string[]
  }>
}

/**
 * Where the `(app)` gate sends a visitor with no session, carrying `?next=`,
 * and where the account lands a browser it has just signed out — deleted, or
 * signed out everywhere (`?left=`, with the mark `SIGNED_OUT_COOKIE` the
 * account set as it left, which a link from elsewhere cannot) — which the
 * card says above the form. A session that ended under its visitor says so
 * too (`?left=ended`, from the gate or the query client), to a browser still
 * holding that session's cookie. Someone already signed in goes straight on
 * (scope 01). The published legal pages are read here, on the server, for
 * the line the card shows beside a provider button.
 */
export default async function SignInPage({ searchParams }: SignInPageProps) {
  const params = await searchParams
  const next = safeNextPath(singleParam(params.next))
  if (await hasLiveSession()) redirect(nextOrHome(next))
  const mark = (await cookies()).get(SIGNED_OUT_COOKIE)?.value
  return (
    <SignIn
      next={next}
      legalLinks={publishedLegalLinks()}
      notice={
        singleParam(params.oauth) === "failed"
          ? "We couldn't sign you in with that account. Try again or use your email."
          : (signedOutNotice(params.left, mark) ??
            sessionEndedNotice(params.left, await holdsEndedSession()))
      }
    />
  )
}
