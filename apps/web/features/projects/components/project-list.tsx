import { ConceptLink } from "@/components/concept-link"
import type { Project, ProjectState } from "@acme/shared"
import { buttonVariants } from "@acme/ui/components/button"
import { Card, CardContent } from "@acme/ui/components/card"
import { EmptyState } from "@acme/ui/components/empty-state"
import { ArchiveIcon, FolderIcon, FolderKanbanIcon } from "lucide-react"
import Link from "next/link"
import type { ReactNode } from "react"

import { Timestamp } from "@/components/timestamp"
import { whoMay } from "@/lib/roles"
import { APP_ROUTES, ARCHIVED_PROJECTS_ROUTE, projectPath } from "@/lib/routes"

/** Which of the list's two views is showing (`?state=`, scope 03). */
export type ProjectListView = ProjectState

/**
 * The active Workspace's Projects as a grid (`GET
 * /workspaces/:workspaceId/projects`), each card opening its overview. Pure:
 * the page reads them. The default view is the active Projects; archived
 * ones are kept and listed on their own view, which the empty state links
 * to (scope 03 § UI). There the tab and each card's "Archived" time say the
 * state, so a card carries no badge of its own. With nothing to list, the
 * empty state says what the reader can do: create one, or ask who can.
 */
export function ProjectList({
  projects,
  view,
  createAction,
}: {
  projects: readonly Project[]
  view: ProjectListView
  /** `+ New project`, where the caller may create one. */
  createAction?: ReactNode
}) {
  if (projects.length === 0) {
    return view === "active" ? (
      <EmptyState
        icon={<FolderKanbanIcon aria-hidden />}
        title="No active projects"
        description={
          createAction
            ? "Create a project to give your team a place to work."
            : `Ask ${whoMay("editProjects")} to create one.`
        }
        action={
          <>
            {createAction}
            <Link
              href={ARCHIVED_PROJECTS_ROUTE}
              className={buttonVariants({ variant: "link", size: "sm" })}
            >
              See archived projects
            </Link>
          </>
        }
      >
        <ConceptLink slug="concepts/project" />
      </EmptyState>
    ) : (
      <EmptyState
        icon={<ArchiveIcon aria-hidden />}
        title="No archived projects"
        description="Archived projects stay here, read-only, until an admin restores them."
        action={
          <Link
            href={APP_ROUTES.projects}
            className={buttonVariants({ variant: "link", size: "sm" })}
          >
            Back to active projects
          </Link>
        }
      >
        <ConceptLink slug="concepts/project" />
      </EmptyState>
    )
  }

  return (
    <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {projects.map((project) => (
        // The name is the link, stretched over the card; the time sits above
        // it, so it takes focus of its own for its exact value (a focusable
        // inside a link would nest one in the other).
        <li key={project.id} className="group relative">
          <Card className="h-full transition-colors group-hover:border-foreground/20">
            <CardContent className="flex h-full flex-col gap-3">
              <div className="flex items-center gap-2">
                <FolderIcon
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <h3 className="truncate type-h4">
                  <Link
                    href={projectPath(project.id)}
                    className="outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
                  >
                    {project.name}
                  </Link>
                </h3>
              </div>
              {project.description ? (
                <p className="type-body text-muted-foreground">
                  {project.description}
                </p>
              ) : null}
              <p className="relative mt-auto type-label text-muted-foreground">
                {project.archived_at ? "Archived" : "Created"}{" "}
                <Timestamp iso={project.archived_at ?? project.created_at} />
              </p>
            </CardContent>
          </Card>
        </li>
      ))}
    </ul>
  )
}
