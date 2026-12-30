import { onboardingProgress } from "@acme/shared/constants"
import { MetricCard, MetricCardGrid } from "@acme/ui/components/metric-card"
import { formatCount } from "@acme/ui/lib/format"

import { humanizeState } from "@/components/formatters"
import { ServerPanelError } from "@/components/panel-error"
import type { SessionWorkspace } from "@/lib/active-workspace"
import { readPanel } from "@/lib/panel-read"

import {
  readActiveProjects,
  readOnboarding,
  readWorkspaceMembers,
} from "../read"
import { OnboardingCard } from "./onboarding-card"
import { PlanHint } from "./plan-hint"
import { RecentProjects } from "./recent-projects"

/**
 * The dashboard's panels (scope 08's inventory: panel skeletons at final
 * size, per-panel retry). Each is a Server Component reading through
 * `readPanel`, so one that fails shows its failure and a retry in its own
 * place while the others render.
 */

/**
 * The onboarding card while any of its three steps is open: derived here
 * from the Workspace's name, its Members, open invitations and Projects by
 * the shared `onboardingProgress()` — no table stores it — and gone once all
 * three hold. The page leaves it out once the User has dismissed it.
 */
export async function OnboardingPanel({
  workspace,
}: {
  workspace: SessionWorkspace
}) {
  const facts = await readPanel(() => readOnboarding(workspace))
  if (!facts.ok) {
    return <ServerPanelError what="Getting started" failure={facts.failure} />
  }

  const progress = onboardingProgress({
    workspaceName: workspace.name,
    ...facts.data,
    dismissedAt: null,
  })
  if (progress.complete) return null

  return (
    <OnboardingCard
      workspace={{
        id: workspace.id,
        name: workspace.name,
        role: workspace.role,
        seats: workspace.limits.seats,
        projects: workspace.limits.projects,
      }}
      steps={progress.steps}
      seatsUsed={facts.data.members + facts.data.openInvitations}
    />
  )
}

/** A plan limit as a metric's hint: "3 on this plan", or unlimited. */
function onPlan(limit: number | null, noun: string): string {
  return limit === null
    ? `Unlimited ${noun} on this plan`
    : `${formatCount(limit)} ${noun} on this plan`
}

/**
 * The Workspace in three figures: its Members and its active Projects, each
 * beside the plan's limit from the envelope, and the plan itself.
 */
export async function OverviewPanel({
  workspace,
}: {
  workspace: SessionWorkspace
}) {
  const read = await readPanel(() =>
    Promise.all([
      readWorkspaceMembers(workspace.id),
      readActiveProjects(workspace.id),
    ])
  )
  if (!read.ok) {
    return <ServerPanelError what="The overview" failure={read.failure} />
  }
  const [members, projects] = read.data
  const projectCount = `${formatCount(projects.data.length)}${projects.has_more ? "+" : ""}`

  return (
    <MetricCardGrid className="lg:grid-cols-3 xl:grid-cols-3">
      <MetricCard
        label="Members"
        value={formatCount(members.length)}
        hint={onPlan(workspace.limits.seats, "seats")}
      />
      <MetricCard
        label="Active projects"
        value={projectCount}
        hint={onPlan(workspace.limits.projects, "active projects")}
      />
      <MetricCard
        label="Plan"
        value={humanizeState(workspace.plan)}
        hint={<PlanHint role={workspace.role} />}
      />
    </MetricCardGrid>
  )
}

/** The newest active Projects, or the way to create the first. */
export async function RecentProjectsPanel({
  workspace,
}: {
  workspace: SessionWorkspace
}) {
  const read = await readPanel(() => readActiveProjects(workspace.id))
  if (!read.ok) {
    return <ServerPanelError what="Recent projects" failure={read.failure} />
  }
  return (
    <RecentProjects
      projects={read.data.data.slice(0, RECENT_PROJECTS)}
      workspace={{
        id: workspace.id,
        role: workspace.role,
        projectLimit: workspace.limits.projects,
      }}
    />
  )
}

/** How many Projects the dashboard lists. */
const RECENT_PROJECTS = 5
