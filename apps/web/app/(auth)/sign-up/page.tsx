import type { Metadata } from "next"
import { redirect } from "next/navigation"

import { SignUp } from "@/features/auth/components/sign-up"
import { singleParam } from "@/features/auth/search-params"
import { publishedLegalLinks } from "@/features/legal/documents"
import { nextOrHome, safeNextPath } from "@/lib/routes"
import { hasLiveSession } from "@/lib/session"

export const metadata: Metadata = { title: "Create your account" }

type SignUpPageProps = {
  searchParams: Promise<{ next?: string | string[] }>
}

/**
 * Sign-up creates the account and its home in one transaction,
 * then lands on `next` — an invitation, say — or the dashboard.
 *
 * The card names the legal pages that are published, which this reads on
 * the server and hands down as plain data.
 */
export default async function SignUpPage({ searchParams }: SignUpPageProps) {
  const next = safeNextPath(singleParam((await searchParams).next))
  if (await hasLiveSession()) redirect(nextOrHome(next))
  return <SignUp next={next} legalLinks={publishedLegalLinks()} />
}
