import type { Metadata } from "next"
import { notFound } from "next/navigation"

import { RememberWorkspace } from "@/components/remember-workspace"
import { ProjectHeader } from "@/features/projects/components/project-header"
import { ProjectOverview } from "@/features/projects/components/project-overview"
import { readProject } from "@/features/projects/read-project"
import { requireSession } from "@/lib/session"

type ProjectPageProps = { params: Promise<{ projectId: string }> }

export async function generateMetadata({
  params,
}: ProjectPageProps): Promise<Metadata> {
  const project = await readProject((await params).projectId)
  return { title: project?.name ?? "Project" }
}

/**
 * A Project's overview (scope 03), by its id alone: it works from any
 * context, and opening it moves the workspace switcher to its Workspace. An
 * unknown or foreign id is a 404 inside the shell. The caller's role is the
 * one they hold in the Project's own Workspace, from the envelope: it decides
 * whether the archived banner offers the restore.
 */
export default async function ProjectPage({ params }: ProjectPageProps) {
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
      <ProjectHeader project={project} role={membership.role} />
      <ProjectOverview project={project} />
    </div>
  )
}
