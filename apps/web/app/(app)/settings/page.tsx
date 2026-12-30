import { Badge } from "@acme/ui/components/badge"
import { SectionLabel } from "@acme/ui/components/section-label"
import { formatCount } from "@acme/ui/lib/format"
import { cn } from "@acme/ui/lib/utils"
import type { Metadata } from "next"

import { humanizeState } from "@/components/formatters"
import { NoWorkspace } from "@/components/no-workspace"
import { readMembers } from "@/features/members/read"
import {
  WorkspaceDanger,
  WorkspaceGeneral,
} from "@/features/settings/components/workspace-settings"
import { activeWorkspace } from "@/lib/active-workspace"
import { ROLE_SUMMARY, roleAllows } from "@/lib/roles"
import { requireSession, withSession } from "@/lib/session"

export const metadata: Metadata = { title: "Settings" }

/**
 * Settings → General (scope 02): the active Workspace's name and slug,
 * the caller's role, what its plan allows — read from the envelope, never
 * recomputed, and labelled as limits so a bare figure never
 * reads as a count — and, last, the danger zone. For the `owner` the page
 * also reads the Members, the people a transfer can go to.
 */
export default async function SettingsPage() {
  const session = await requireSession()
  const workspace = activeWorkspace(session)
  if (!workspace) return <NoWorkspace />

  const { limits } = workspace
  const members = roleAllows(workspace.role, "transferWorkspace")
    ? await withSession((init) => readMembers(workspace.id, init))
    : null

  return (
    <div className="flex flex-col gap-10">
      <WorkspaceGeneral workspace={workspace} />

      <section aria-label="Your role and plan">
        <SectionLabel>Role and plan</SectionLabel>
        {/* The role's sentence takes the whole row, so it keeps to two lines;
            the plan and its four limits sit two to a row under it. */}
        <dl className="mt-5 grid max-w-3xl gap-5 sm:grid-cols-2">
          <Row label="Your role" className="sm:col-span-2">
            <span className="flex flex-col gap-1">
              <Badge variant="mono">{humanizeState(workspace.role)}</Badge>
              <span className="type-body text-muted-foreground">
                {ROLE_SUMMARY[workspace.role]}
              </span>
            </span>
          </Row>
          <Row label="Plan">
            <Badge variant="mono">{humanizeState(workspace.plan)}</Badge>
          </Row>
          <Row label="Seat limit">{limitOf(limits.seats)}</Row>
          <Row label="Active project limit">{limitOf(limits.projects)}</Row>
          <Row label="Monthly AI generation limit">
            {limitOf(limits.generationsPerMonth)}
          </Row>
          <Row label="Monthly chat message limit">
            {limitOf(limits.chatMessagesPerMonth)}
          </Row>
        </dl>
        <p className="mt-5 max-w-prose type-body text-muted-foreground">
          Seats include members and pending invitations.
        </p>
      </section>

      <WorkspaceDanger
        workspace={workspace}
        meId={session.user.id}
        initialMembers={members}
      />
    </div>
  )
}

/** A plan limit as the envelope has it: a number, or null for unlimited. */
function limitOf(value: number | null) {
  return (
    <span data-numeric className="type-h4">
      {value === null ? "Unlimited" : formatCount(value)}
    </span>
  )
}

function Row({
  label,
  className,
  children,
}: {
  label: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <dt className="type-label text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  )
}
