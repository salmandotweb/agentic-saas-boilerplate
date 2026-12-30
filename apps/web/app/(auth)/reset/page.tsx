import type { Metadata } from "next"

import { ResetPassword } from "@/features/auth/components/reset-password"
import { singleParam } from "@/features/auth/search-params"

export const metadata: Metadata = { title: "Reset your password" }

type ResetPageProps = {
  searchParams: Promise<{ token?: string | string[] }>
}

/**
 * Without a token, ask for a reset link; with the one from the
 * `password-reset` mail, choose a new password. Works signed in or out.
 */
export default async function ResetPage({ searchParams }: ResetPageProps) {
  const { token } = await searchParams
  return <ResetPassword token={singleParam(token)} />
}
