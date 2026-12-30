import { PageHeader } from "@acme/ui/components/page-header"

import { type RouteTab, RouteTabs } from "@/components/route-tabs"
import { activeWorkspace } from "@/lib/active-workspace"
import { SETTINGS_ROUTES } from "@/lib/routes"
import { requireSession } from "@/lib/session"

/**
 * The Settings section's tabs, one per `/settings/*` route (scope 02). A
 * page for a feature the plan leaves out keeps its tab and says which plan
 * has it, so the tabs never change with the plan.
 */
const SETTINGS_TABS: readonly RouteTab[] = [
  { href: SETTINGS_ROUTES.general, label: "General" },
  { href: SETTINGS_ROUTES.members, label: "Members" },
  { href: SETTINGS_ROUTES.billing, label: "Billing" },
  { href: SETTINGS_ROUTES.auditLog, label: "Audit log" },
  { href: SETTINGS_ROUTES.serviceTokens, label: "Service tokens" },
]

/**
 * Settings for the active Workspace (ADR-006): the header and the tab row
 * stay put while a tab's own page loads below them. The session read is the
 * `(app)` layout's, memoised for the request; a User in no Workspace gets the
 * page alone, which says so.
 */
export default async function SettingsLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const workspace = activeWorkspace(await requireSession())
  if (!workspace) return children

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-6">
        <PageHeader
          eyebrow={workspace.name}
          title="Settings"
          description="This workspace, the people in it, and what its plan allows."
        />
        <RouteTabs label="Settings" tabs={SETTINGS_TABS} />
      </div>
      {children}
    </div>
  )
}
