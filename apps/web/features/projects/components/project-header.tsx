import type { MemberRole, Project } from "@acme/shared"
import { Badge } from "@acme/ui/components/badge"
import { PageHeader } from "@acme/ui/components/page-header"
import { ArchiveIcon } from "lucide-react"
import type { ReactNode } from "react"

import { RouteTabs } from "@/components/route-tabs"
import { roleAllows, whoMay } from "@/lib/roles"
import { projectPath, projectSettingsPath } from "@/lib/routes"

import { ProjectRestore } from "./project-restore"

/**
 * The top of a Project's pages: its name and description, and the tab row
 * between its overview and its settings — a new page of a Project joins the
 * row with its route (scope 03). An archived Project says so here, on every
 * tab, in one
 * line with the way back beside it: the restore itself for `admin` and above
 * (`project:manage`), and who to ask below them. The settings tab has its
 * own restore, in the danger zone, so there the line points to it rather
 * than offering a second one (`restoreBelow`).
 */
export function ProjectHeader({
  project,
  role,
  restoreBelow = false,
}: {
  project: Project
  /** The caller's role in the Project's Workspace. */
  role: MemberRole
  /** The page offers the restore lower down: the settings' danger zone. */
  restoreBelow?: boolean
}) {
  const archived = project.state === "archived"
  const canRestore = roleAllows(role, "manageProjects")
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Project"
        title={
          <span className="flex min-w-0 items-center gap-3">
            <span className="truncate">{project.name}</span>
            {archived ? <Badge variant="mono">Archived</Badge> : null}
          </span>
        }
        description={project.description ?? undefined}
      />
      {archived ? (
        <ArchivedNotice
          restore={
            !canRestore ? null : restoreBelow ? (
              "below"
            ) : (
              <ProjectRestore project={project} />
            )
          }
        />
      ) : null}
      <RouteTabs
        label="Project"
        tabs={[
          { href: projectPath(project.id), label: "Overview" },
          { href: projectSettingsPath(project.id), label: "Settings" },
        ]}
      />
    </div>
  )
}

/**
 * The archived Project's one line, with the way back beside it: `restore`,
 * the restore's own trigger, for `admin` and above — or `"below"` where the
 * page offers it lower down, which the line then says — and for anyone
 * else (`null`), who to ask. A view, so the gallery shows each without a
 * query client.
 */
export function ArchivedNotice({
  restore,
}: {
  restore: ReactNode | "below" | null
}) {
  const hint =
    restore === null
      ? ` Ask ${whoMay("manageProjects")} to restore it.`
      : restore === "below"
        ? " Restore it in the danger zone below."
        : null
  return (
    <div
      data-slot="archived-notice"
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-lg border border-border bg-muted/40 px-4 py-3"
    >
      <p className="flex min-w-0 items-center gap-2.5 type-body text-foreground">
        <ArchiveIcon
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
        />
        <span>
          This project is archived and read-only.
          {hint ? <span className="text-muted-foreground">{hint}</span> : null}
        </span>
      </p>
      {restore === null || restore === "below" ? null : restore}
    </div>
  )
}
