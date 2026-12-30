"use client"

import type { Project } from "@acme/shared"

import { problemDetail } from "@/features/auth/problem"
import { planLimitOf } from "@/lib/api"

import { useSetProjectArchived } from "../hooks/use-projects"
import { RestoreProjectConfirm } from "./project-danger-zone"

/**
 * The archived banner's restore, for `admin` and above: the same
 * confirmation as the danger zone's row, offered where the reader already
 * is rather than in settings. It ends in a toast, and the page refreshes
 * into the active Project.
 */
export function ProjectRestore({
  project,
}: {
  project: Pick<Project, "id" | "workspace_id" | "name">
}) {
  const restore = useSetProjectArchived(project)
  return (
    <RestoreProjectConfirm
      name={project.name}
      write={{
        pending: restore.isPending,
        failure: restore.error ? problemDetail(restore.error) : null,
        planLimit: planLimitOf(restore.error),
      }}
      onRestore={() => restore.mutateAsync(false)}
      onDismiss={() => restore.reset()}
    />
  )
}
