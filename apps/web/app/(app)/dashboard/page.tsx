import { PageHeader } from "@acme/ui/components/page-header"
import type { Metadata } from "next"
import { Suspense } from "react"

import { NoWorkspace } from "@/components/no-workspace"
import {
  OnboardingPanel,
  OverviewPanel,
  RecentProjectsPanel,
} from "@/features/dashboard/components/dashboard-panels"
import {
  OverviewPanelSkeleton,
  RecentProjectsSkeleton,
} from "@/features/dashboard/components/dashboard-skeletons"
import { activeWorkspace } from "@/lib/active-workspace"
import { requireSession } from "@/lib/session"

export const metadata: Metadata = { title: "Dashboard" }

/**
 * The Workspace's home, where sign-in lands (scope 08): the onboarding card
 * while a step is open, the Workspace in three figures, and its newest
 * Projects. Each panel fails on its own, with a retry.
 *
 * The card is read before the page shows, not streamed: whether a step is
 * still open is not known until its reads answer, so a skeleton could stand
 * for a card that never lands and push the panels down when it did. Once
 * the User has dismissed it, it is not read at all. The route's
 * `loading.tsx` is the header alone, for the same reason.
 */
export default async function DashboardPage() {
  const session = await requireSession()
  const workspace = activeWorkspace(session)
  if (!workspace) return <NoWorkspace />

  return (
    <div className="flex flex-col gap-10">
      <PageHeader
        eyebrow={workspace.name}
        title="Dashboard"
        description="Your workspace at a glance."
      />

      {session.preferences.onboarding_dismissed_at ? null : (
        <OnboardingPanel workspace={workspace} />
      )}

      <Suspense fallback={<OverviewPanelSkeleton />}>
        <OverviewPanel workspace={workspace} />
      </Suspense>

      <Suspense fallback={<RecentProjectsSkeleton />}>
        <RecentProjectsPanel workspace={workspace} />
      </Suspense>
    </div>
  )
}
