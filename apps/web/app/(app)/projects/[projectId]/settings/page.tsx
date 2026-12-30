import type { Metadata } from "next"
import { notFound } from "next/navigation"

import { RememberWorkspace } from "@/components/remember-workspace"
import { ProjectHeader } from "@/features/projects/components/project-header"
import { ProjectSettings } from "@/features/projects/components/project-settings"
import { readProject } from "@/features/projects/read-project"
import { requireSession } from "@/lib/session"

type ProjectSettingsPageProps = { params: Promise<{ projectId: string }> }

export async function generateMetadata({
  params,
}: ProjectSettingsPageProps): Promise<Metadata> {
  const project = await readProject((await params).projectId)
  return { title: project ? `${project.name} settings` : "Project settings" }
}

/**
 * A Project's settings and danger zone (scope 03). The caller's role is the
 * one they hold in the Project's own Workspace, from the envelope, since the
 * route works from any context — and opening it moves the workspace switcher
 * there, as the overview does.
 */
export default async function ProjectSettingsPage({
  params,
}: ProjectSettingsPageProps) {
  const { projectId } = await params
  const [session, project] = await Promise.all([
    requireSession(),
    readProject(projectId),
  ])
  if (!project) notFound()
  const membership = session.workspaces.find(
    (workspace) => workspace.id === project.workspace_id
  )
  if (!membership) notFound()

  return (
    <div className="flex flex-col gap-10">
      <RememberWorkspace workspaceId={project.workspace_id} />
      {/* The danger zone below restores it: the banner points there. */}
      <ProjectHeader project={project} role={membership.role} restoreBelow />
      <ProjectSettings project={project} role={membership.role} />
    </div>
  )
}
