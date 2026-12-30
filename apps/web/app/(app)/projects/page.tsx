import type { Project } from "@acme/shared"
import { MAX_PAGE_SIZE } from "@acme/shared/constants"
import { PageHeader } from "@acme/ui/components/page-header"
import type { Metadata } from "next"

import { NoWorkspace } from "@/components/no-workspace"
import { RouteTabs } from "@/components/route-tabs"
import { NewProject } from "@/features/projects/components/new-project"
import { ProjectList } from "@/features/projects/components/project-list"
import {
  projectListQuery,
  projectListView,
  projectsInView,
} from "@/features/projects/project-list-view"
import { activeWorkspace } from "@/lib/active-workspace"
import { apiAll } from "@/lib/api"
import { roleAllows } from "@/lib/roles"
import { APP_ROUTES, ARCHIVED_PROJECTS_ROUTE } from "@/lib/routes"
import { requireSession, withSession } from "@/lib/session"

export const metadata: Metadata = { title: "Projects" }

const VIEW_TABS = [
  { href: APP_ROUTES.projects, label: "Active" },
  { href: ARCHIVED_PROJECTS_ROUTE, label: "Archived" },
] as const

type ProjectsPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

/**
 * The active Workspace's Projects (scope 03), from `GET
 * /workspaces/:workspaceId/projects`: the active ones by default, and the
 * archived ones at `?state=archived` (the API adds them with
 * `include_archived`). `+ New project` is the page's primary action for
 * `member` and above, and `?create=1` opens its dialog on arrival
 * (`NEW_PROJECT_ROUTE`).
 */
export default async function ProjectsPage({
  searchParams,
}: ProjectsPageProps) {
  const workspace = activeWorkspace(await requireSession())
  if (!workspace) return <NoWorkspace />

  const params = await searchParams
  const view = projectListView(params.state)
  const creating = params.create === "1"
  const listed = await withSession((init) =>
    apiAll<Project>(`/workspaces/${workspace.id}/projects`, {
      ...init,
      limit: MAX_PAGE_SIZE,
      query: projectListQuery(view),
    })
  )
  const projects = projectsInView(view, listed.data)

  const create = roleAllows(workspace.role, "editProjects") ? (
    <NewProject
      // Arriving with `?create=1` while already on the page mounts it afresh,
      // so the dialog opens then too.
      key={creating ? "create" : "list"}
      workspaceId={workspace.id}
      projectLimit={workspace.limits.projects}
      role={workspace.role}
      openOnArrival={creating}
    />
  ) : undefined

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-6">
        <PageHeader
          eyebrow={workspace.name}
          title="Projects"
          description="Keep each piece of your team's work in its own project."
          actions={
            view === "active" && projects.length > 0 ? create : undefined
          }
        />
        <RouteTabs
          label="Projects"
          tabs={VIEW_TABS}
          currentHref={
            view === "archived" ? ARCHIVED_PROJECTS_ROUTE : APP_ROUTES.projects
          }
        />
      </div>

      <ProjectList projects={projects} view={view} createAction={create} />
    </div>
  )
}
