import type { MemberRole, Project } from "@acme/shared"
import { buttonVariants } from "@acme/ui/components/button"
import { EmptyState } from "@acme/ui/components/empty-state"
import { SectionLabel } from "@acme/ui/components/section-label"
import { FolderIcon, FolderKanbanIcon } from "lucide-react"
import Link from "next/link"

import { ConceptLink } from "@/components/concept-link"
import { Timestamp } from "@/components/timestamp"
import { NewProject } from "@/features/projects/components/new-project"
import { roleAllows, whoMay } from "@/lib/roles"
import { APP_ROUTES, projectPath } from "@/lib/routes"

/**
 * The dashboard's newest active Projects (scope 08), each a link to its
 * overview with when it was created, and a link to the whole list. With
 * none, the way to create the first — or, below `member`, who can.
 */
export function RecentProjects({
  projects,
  workspace,
}: {
  projects: readonly Project[]
  workspace: { id: string; role: MemberRole; projectLimit: number | null }
}) {
  const canCreate = roleAllows(workspace.role, "editProjects")
  return (
    <section aria-label="Recent projects" data-slot="recent-projects">
      <div className="flex items-center justify-between gap-3">
        <SectionLabel>Recent projects</SectionLabel>
        {projects.length > 0 ? (
          <Link
            href={APP_ROUTES.projects}
            className={buttonVariants({ variant: "link", size: "sm" })}
          >
            View all
          </Link>
        ) : null}
      </div>
      {projects.length === 0 ? (
        <EmptyState
          className="mt-5"
          icon={<FolderKanbanIcon />}
          title="No projects yet"
          description={
            canCreate
              ? "Create one to give your team's work a place to live."
              : `Ask ${whoMay("editProjects")} to create one.`
          }
          action={
            canCreate ? (
              <NewProject
                workspaceId={workspace.id}
                projectLimit={workspace.projectLimit}
                role={workspace.role}
              />
            ) : null
          }
        >
          <ConceptLink slug="concepts/project" />
        </EmptyState>
      ) : (
        <ul className="mt-5 divide-y divide-border rounded-lg border border-border bg-card">
          {projects.map((project) => (
            <li
              key={project.id}
              className="flex items-center justify-between gap-4 px-4 py-3"
            >
              <Link
                href={projectPath(project.id)}
                className="flex min-w-0 items-center gap-2.5 rounded-sm text-sm font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              >
                <FolderIcon
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <span className="truncate">{project.name}</span>
              </Link>
              <span className="shrink-0 type-label text-muted-foreground">
                <Timestamp iso={project.created_at} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
