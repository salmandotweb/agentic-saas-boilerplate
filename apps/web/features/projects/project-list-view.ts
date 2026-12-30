import type { Project } from "@acme/shared"

import type { ProjectListView } from "./components/project-list"

/**
 * The `/projects` page's two views (scope 03 § UI): the active Projects by
 * default, and the archived ones at `?state=archived`
 * (`ARCHIVED_PROJECTS_ROUTE`). Anything else in `?state=` is the default.
 */
export function projectListView(
  state: string | string[] | undefined
): ProjectListView {
  return state === "archived" ? "archived" : "active"
}

/**
 * The query `GET /workspaces/:workspaceId/projects` takes for a view. The API
 * leaves archived Projects out unless `include_archived` asks for them, so
 * archiving one takes it out of the default view (scope 03, "Project record,
 * list, settings").
 */
export function projectListQuery(view: ProjectListView): {
  include_archived: boolean
} {
  return { include_archived: view === "archived" }
}

/** The rows a view shows, of those the API returned for its query. */
export function projectsInView(
  view: ProjectListView,
  projects: readonly Project[]
): Project[] {
  const state = view === "archived" ? "archived" : "active"
  return projects.filter((project) => project.state === state)
}
