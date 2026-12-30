import type { CreateWorkspace, UpdateWorkspace } from "@acme/shared/schemas"

import { isApiError } from "@/lib/api"
import {
  type FieldErrors,
  serverFieldErrors,
} from "@/features/auth/form-errors"
import { formFailure } from "@/features/auth/problem"

export type WorkspaceField = "name" | "slug"
export type WorkspaceValues = Record<WorkspaceField, string>

/**
 * The merge-patch a save sends: only the fields that changed, trimmed.
 * Sending an unchanged slug would ask the API to resolve it again, and a
 * slug is suffixed when another Workspace holds it — so nothing unchanged is
 * sent at all.
 */
export function workspacePatch(
  saved: WorkspaceValues,
  values: WorkspaceValues
): UpdateWorkspace {
  const patch: UpdateWorkspace = {}
  const name = values.name.trim()
  const slug = values.slug.trim()
  if (name !== saved.name) patch.name = name
  if (slug !== saved.slug) patch.slug = slug
  return patch
}

/**
 * The `POST /workspaces` body for "Create workspace" (scope 02): the name,
 * trimmed, and the slug only when someone typed one. The slug the dialog
 * derives is a preview: left out, the API derives the same one, and a
 * reserved one moves to its first free suffix, where a reserved slug that is
 * sent is `409`. Either way, one another Workspace holds is suffixed.
 */
export function createWorkspaceBody(
  values: WorkspaceValues,
  slugEdited: boolean
): CreateWorkspace {
  const body: CreateWorkspace = { name: values.name.trim() }
  const slug = values.slug.trim()
  if (slugEdited && slug) body.slug = slug
  return body
}

/**
 * The API's refusals under their field: a `422` names the field, and a `409`
 * on a save that sent a slug is that slug being reserved. Any other `409` —
 * a create past `maxWorkspacesPerOwner` — belongs to no field.
 */
export function workspaceFieldErrors(
  error: unknown,
  sent: UpdateWorkspace | undefined
): FieldErrors<WorkspaceField> {
  const errors = serverFieldErrors(error, ["name", "slug"] as const)
  if (isApiError(error, "conflict") && sent?.slug !== undefined) {
    errors.slug ??= error.message
  }
  return errors
}

/** A refusal that belongs to no one field, said above the save. */
export function workspaceFailure(
  error: unknown,
  sent: UpdateWorkspace | undefined
): string | null {
  if (!error) return null
  if (Object.keys(workspaceFieldErrors(error, sent)).length > 0) return null
  return formFailure(error, [])
}

/**
 * What a save reports: the slug the API stored when it is not the one asked
 * for (a taken slug is suffixed, never refused), else that it saved.
 */
export function savedNotice(sent: UpdateWorkspace, savedSlug: string): string {
  if (sent.slug !== undefined && sent.slug !== savedSlug) {
    return `Saved. Another workspace uses “${sent.slug}”, so the slug is “${savedSlug}”.`
  }
  return "Saved."
}
