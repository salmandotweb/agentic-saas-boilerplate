import type {
  CreateProject,
  Project,
  UpdateProject,
} from "@acme/shared/schemas"

import { isApiError } from "@/lib/api"
import {
  type FieldErrors,
  serverFieldErrors,
} from "@/features/auth/form-errors"
import { formFailure } from "@/features/auth/problem"

export type ProjectField = "name" | "slug" | "description"
export type ProjectValues = Record<ProjectField, string>

const FIELDS: readonly ProjectField[] = ["name", "slug", "description"]

/** A Project's fields as the settings form edits them. */
export function projectValues(project: Project): ProjectValues {
  return {
    name: project.name,
    slug: project.slug,
    description: project.description ?? "",
  }
}

/**
 * The merge-patch a save sends: the fields that changed, trimmed, and an
 * emptied description as `null`. Never `archived` — that is the danger
 * zone's, `admin` and above, and a `member`'s `PATCH` carrying it is
 * refused whole (`403`, scope 03). An unchanged slug is not
 * sent either: the API would resolve it again, and a slug is suffixed when
 * another Project holds it.
 */
export function projectPatch(
  saved: ProjectValues,
  values: ProjectValues
): UpdateProject {
  const patch: UpdateProject = {}
  const name = values.name.trim()
  const slug = values.slug.trim()
  const description = values.description.trim()
  if (name !== saved.name) patch.name = name
  if (slug !== saved.slug) patch.slug = slug
  if (description !== saved.description.trim()) {
    patch.description = description === "" ? null : description
  }
  return patch
}

/**
 * The `POST` body for a new Project. An empty field is left out: the API
 * derives the slug from the name (suffixed if another Project holds it).
 */
export function createProjectBody(values: ProjectValues): CreateProject {
  const body: CreateProject = { name: values.name.trim() }
  const slug = values.slug.trim()
  const description = values.description.trim()
  if (slug) body.slug = slug
  if (description) body.description = description
  return body
}

/**
 * The API's refusals under their field: a `422` names it, and a `409` on a
 * request that sent a slug is that slug being reserved.
 */
export function projectFieldErrors(
  error: unknown,
  sentSlug: boolean
): FieldErrors<ProjectField> {
  const errors = serverFieldErrors(error, FIELDS)
  if (isApiError(error, "conflict") && sentSlug) errors.slug ??= error.message
  return errors
}

/**
 * A refusal that belongs to no one field, said above the save — except the
 * plan limit, which the caller shows as its own notice (`planLimitOf`).
 */
export function projectFailure(
  error: unknown,
  sentSlug: boolean
): string | null {
  if (!error || isApiError(error, "plan_limit_reached")) return null
  if (Object.keys(projectFieldErrors(error, sentSlug)).length > 0) return null
  return formFailure(error, [])
}

/**
 * What a save reports: the slug the API stored when it is not the one asked
 * for (a slug another Project holds is suffixed, never refused), else that
 * it saved.
 */
export function projectSavedNotice(
  sent: UpdateProject,
  storedSlug: string
): string {
  if (sent.slug !== undefined && sent.slug !== storedSlug) {
    return `Saved. Another project in this workspace uses “${sent.slug}”, so the slug is “${storedSlug}”.`
  }
  return "Saved."
}
