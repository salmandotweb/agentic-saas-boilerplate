import type { Metadata } from "next"

import {
  AccountDanger,
  PasswordSettings,
  Sessions,
} from "@/features/account/components/account-settings"
import {
  readIdentities,
  readOAuthProviders,
  readSessions,
} from "@/features/account/read"
import { LinkedIdentities } from "@/features/account/components/linked-identities"
import { FormFailure } from "@/features/auth/components/auth-form"
import { activeWorkspace } from "@/lib/active-workspace"
import { readPanel } from "@/lib/panel-read"
import { requireSession, withSession } from "@/lib/session"

export const metadata: Metadata = { title: "Security" }

/** The password form's anchor, which the sessions list's empty state links to. */
const PASSWORD_SECTION = "password"

/**
 * Account → Security (scope 01): the password, the other ways to sign in,
 * the sessions — every browser signed in, this one marked, each signed out
 * on its own or all at once — and, last, deleting the account. The linked
 * accounts and the providers on offer are read before the page paints, so a
 * product with no provider shows no Linked accounts section, and nothing
 * moves once the page is up; a read that fails leaves the section to ask
 * again from the browser rather than failing the page. Which Workspaces the account owns, and so
 * whether it can be deleted yet, is the envelope's, as is the active one,
 * whose settings `/settings` opens.
 */
export default async function AccountSecurityPage({
  searchParams,
}: {
  searchParams: Promise<{ oauth?: string }>
}) {
  const query = await searchParams
  const session = await requireSession()
  const { user, preferences, workspaces } = session
  const [sessions, linked] = await Promise.all([
    withSession((init) => readSessions(init)),
    readPanel(() =>
      withSession(async (init) => {
        const [identities, providers] = await Promise.all([
          readIdentities(init),
          readOAuthProviders(init),
        ])
        return { identities, providers }
      })
    ),
  ])
  const owned = workspaces
    .filter((workspace) => workspace.role === "owner")
    .map(({ id, name }) => ({ id, name }))

  return (
    <div className="flex flex-col gap-10">
      <PasswordSettings id={PASSWORD_SECTION} />
      {/* Gone with nothing inside, so it leaves no second gap behind. */}
      <div className="flex flex-col gap-4 empty:hidden">
        <FormFailure
          failure={
            query.oauth === "failed"
              ? "The account could not be linked. Try again."
              : null
          }
        />
        <LinkedIdentities initial={linked.ok ? linked.data : null} />
      </div>
      <Sessions
        initialSessions={sessions}
        timeZone={preferences.timezone}
        passwordHref={`#${PASSWORD_SECTION}`}
      />
      <AccountDanger
        email={user.email}
        ownedWorkspaces={owned}
        activeWorkspaceId={activeWorkspace(session)?.id ?? null}
      />
    </div>
  )
}
