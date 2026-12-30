import type { Metadata } from "next"

import {
  PreferencesSettings,
  ProfileSettings,
} from "@/features/account/components/account-settings"
import { requireSession } from "@/lib/session"

export const metadata: Metadata = { title: "Account" }

/**
 * Account → Profile (scope 01): the name and avatar every Member sees, then
 * the time zone and theme, which follow the account to any browser. All of
 * it is the session envelope's, so the page reads nothing else.
 */
export default async function AccountPage() {
  const { user, preferences } = await requireSession()

  return (
    <div className="flex flex-col gap-10">
      <ProfileSettings user={user} />
      <PreferencesSettings preferences={preferences} />
    </div>
  )
}
