import type { Metadata } from "next"

import { NoWorkspace } from "@/components/no-workspace"
import { Members } from "@/features/members/components/members"
import { readInvitations, readMembers } from "@/features/members/read"
import { activeWorkspace } from "@/lib/active-workspace"
import { roleAllows } from "@/lib/roles"
import { requireSession, withSession } from "@/lib/session"

export const metadata: Metadata = { title: "Members" }

/**
 * Settings → Members (scope 02): the active Workspace's Members, any Member
 * may read them, and — for `admin` and above, who alone may read them — its
 * invitations. The seat limit is the envelope's `limits.seats` (scope 06);
 * the page counts, the API enforces. `?invite=1` opens the invite dialog on
 * arrival (`INVITE_MEMBERS_ROUTE`).
 */
export default async function MembersPage({
  searchParams,
}: {
  searchParams: Promise<{ invite?: string }>
}) {
  const [session, { invite }] = await Promise.all([
    requireSession(),
    searchParams,
  ])
  const workspace = activeWorkspace(session)
  if (!workspace) return <NoWorkspace />

  const canManage = roleAllows(workspace.role, "manageMembers")
  const [members, invitations] = await withSession((init) =>
    Promise.all([
      readMembers(workspace.id, init),
      canManage ? readInvitations(workspace.id, init) : Promise.resolve(null),
    ])
  )

  return (
    <Members
      // Arriving with `?invite=1` while already on the page (the palette from
      // here) mounts it afresh, so the dialog opens then too.
      key={invite === "1" ? "invite" : "members"}
      workspace={{
        id: workspace.id,
        name: workspace.name,
        seats: workspace.limits.seats,
      }}
      meId={session.user.id}
      canManage={canManage}
      initialMembers={members}
      initialInvitations={invitations}
      inviteOnArrival={invite === "1"}
    />
  )
}
