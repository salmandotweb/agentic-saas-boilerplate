import type { Metadata } from "next"

import { VerifyEmail } from "@/features/auth/components/verify-email"
import { singleParam } from "@/features/auth/search-params"
import { readSession } from "@/lib/session"

export const metadata: Metadata = { title: "Verify your email" }

type VerifyPageProps = {
  searchParams: Promise<{
    token?: string | string[]
    next?: string | string[]
    expired?: string | string[]
  }>
}

/**
 * The link in the `verify-email` mail. Works signed in or out: the token is
 * the proof, posted in the body and never put in an API path. The session
 * decides what the card offers besides: a confirmed address is told so rather
 * than offered a link it does not need, an unconfirmed one is named with a
 * resend beside it, and a visitor with no session is sent to sign in first,
 * since only a session can ask for a new link — back here with `?expired=1`
 * when the link they followed was dead, so the card says so again beside the
 * new one. The session read is a courtesy: an API that cannot answer it
 * leaves the page as it would be signed out.
 */
export default async function VerifyPage({ searchParams }: VerifyPageProps) {
  const { token, next, expired } = await searchParams
  const session = await readSession().catch(() => null)
  return (
    <VerifyEmail
      token={singleParam(token)}
      next={singleParam(next)}
      expired={singleParam(expired) === "1"}
      account={
        session
          ? {
              email: session.user.email,
              verified: session.user.email_verified_at !== null,
            }
          : null
      }
    />
  )
}
