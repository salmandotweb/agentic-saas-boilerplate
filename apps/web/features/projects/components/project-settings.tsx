"use client"

import type { MemberRole, Project } from "@acme/shared"
import { useState } from "react"

import { problemDetail } from "@/features/auth/problem"
import { planLimitOf } from "@/lib/api"
import { roleAllows, whoMay } from "@/lib/roles"

import {
  useDeleteProject,
  useSetProjectArchived,
  useUpdateProject,
} from "../hooks/use-projects"
import {
  projectFailure,
  projectFieldErrors,
  projectSavedNotice,
  projectValues,
} from "../project-form"
import { ProjectDangerZone } from "./project-danger-zone"
import { ProjectSettingsForm } from "./project-settings-form"

/**
 * Why the fields read as plain values. The archived banner above already
 * says the Project is archived, so this says only what would change that —
 * and to whom, below the `admin` who can restore it.
 */
export function readOnlyReason(role: MemberRole, archived: boolean): string {
  if (!archived)
    return `${whoMay("editProjects", { sentenceStart: true })} can change these.`
  return roleAllows(role, "manageProjects")
    ? "Restore this project to edit these."
    : "An archived project can't be edited."
}

/**
 * `/projects/:projectId/settings` as a container (scope 03): the fields
 * for `member` and above, and the danger zone for `admin` and above — the
 * floors the API enforces (architecture 02), offered here and nowhere below
 * them. The Project and the caller's role come from the page's server
 * read; every write refreshes it.
 */
export function ProjectSettings({
  project,
  role,
}: {
  project: Project
  /** The caller's role in the Project's Workspace. */
  role: MemberRole
}) {
  const update = useUpdateProject(project)
  const archive = useSetProjectArchived(project)
  const remove = useDeleteProject(project)
  const [notice, setNotice] = useState<string | null>(null)

  const saved = projectValues(project)
  const archived = project.state === "archived"
  const sentSlug = update.variables?.slug !== undefined

  return (
    <div className="flex flex-col gap-10">
      <ProjectSettingsForm
        // A refreshed read starts the form again from what was stored.
        key={JSON.stringify(saved)}
        saved={saved}
        editable={roleAllows(role, "editProjects") && !archived}
        readOnlyReason={readOnlyReason(role, archived)}
        status={update.isPending ? "saving" : "idle"}
        serverErrors={projectFieldErrors(update.error, sentSlug)}
        failure={projectFailure(update.error, sentSlug)}
        notice={notice}
        onSubmit={(patch) => {
          setNotice(null)
          update.mutate(patch, {
            onSuccess: (stored) =>
              setNotice(projectSavedNotice(patch, stored.slug)),
          })
        }}
      />

      {roleAllows(role, "manageProjects") ? (
        <ProjectDangerZone
          name={project.name}
          archived={archived}
          archive={{
            pending: archive.isPending,
            failure: archive.error ? problemDetail(archive.error) : null,
            planLimit: planLimitOf(archive.error),
          }}
          remove={{
            pending: remove.isPending || remove.isSuccess,
            failure: remove.error ? problemDetail(remove.error) : null,
          }}
          onArchive={() => archive.mutateAsync(true)}
          onRestore={() => archive.mutateAsync(false)}
          onDelete={() => remove.mutateAsync()}
          onDismiss={() => {
            archive.reset()
            remove.reset()
          }}
        />
      ) : null}
    </div>
  )
}
