import type { InvitationPreview } from "@acme/shared"
import type { Metadata } from "next"

import { InviteLanding } from "@/features/auth/components/invite-landing"
import { apiData, isApiError } from "@/lib/api"
import { readSession } from "@/lib/session"

export const metadata: Metadata = {
  title: "Workspace invitation",
  // The token is in this page's own URL: never send it on as a referrer.
  referrer: "no-referrer",
}

type InvitePageProps = { params: Promise<{ token: string }> }

/**
 * The link in an invitation mail (D8). `GET /invitations/:token`
 * is public, so what is being joined shows before anyone signs in; accepting
 * needs the invited address's session. Works signed in or out.
 */
export default async function InvitePage({ params }: InvitePageProps) {
  const { token } = await params
  const [preview, session] = await Promise.all([
    previewOf(token),
    // An expired cookie still shows the invitation, as signed out.
    readSession().catch(() => null),
  ])

  return (
    <InviteLanding
      token={token}
      preview={preview}
      email={session?.user.email ?? null}
      timeZone={session?.preferences.timezone ?? null}
    />
  )
}

/** The invitation, or `null` for a token the API does not know (`404`). */
async function previewOf(token: string): Promise<InvitationPreview | null> {
  try {
    return await apiData<InvitationPreview>(
      `/invitations/${encodeURIComponent(token)}`
    )
  } catch (error) {
    if (isApiError(error, "not_found")) return null
    throw error
  }
}
