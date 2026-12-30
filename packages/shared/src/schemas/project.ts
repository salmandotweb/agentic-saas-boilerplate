import { z } from "zod"

import { PROJECT_STATE } from "../constants/derived-state.js"
import { RESERVED_PROJECT_SLUGS } from "../constants/slugs.js"
import { ID_PREFIXES } from "../types/ids.js"
import {
  idSchema,
  nameSchema,
  pageQuerySchema,
  queryFlagSchema,
  slugSchema,
  timestampSchema,
} from "./common.js"

/**
 * The example tenant resource (scope 03): a named thing a Workspace owns,
 * with a create, a list, a detail, a patch, an archive and a delete. Copy its
 * module, schema and screens when you add your own resource. These are the
 * `projects` table's columns (the registry's tie-break). Project slugs are
 * unique per Workspace and may not be a word in `RESERVED_PROJECT_SLUGS`
 * (`settings`, `new`); a slug is a display identity, never a path segment
 * (ADR-006).
 */
export const projectSlugSchema = slugSchema.refine(
  (value) => !(RESERVED_PROJECT_SLUGS as readonly string[]).includes(value),
  "That slug is reserved. Choose another."
)

const projectDescriptionSchema = z
  .string()
  .trim()
  .max(2_000, "Keep the description under 2,000 characters.")

export const projectSchema = z.strictObject({
  id: idSchema(ID_PREFIXES.project),
  workspace_id: idSchema(ID_PREFIXES.workspace),
  name: nameSchema,
  slug: projectSlugSchema,
  description: projectDescriptionSchema.nullable(),
  /** Derived from `archived_at` by `projectState()`; see derived-state. */
  state: z.enum(PROJECT_STATE),
  /** Null once the creating account is gone. */
  created_by: idSchema(ID_PREFIXES.user).nullable(),
  archived_at: timestampSchema.nullable(),
  created_at: timestampSchema,
  updated_at: timestampSchema,
})
export type Project = z.infer<typeof projectSchema>

/** `POST /workspaces/:workspaceId/projects`; the slug is derived when omitted. */
export const createProjectSchema = z.strictObject({
  name: nameSchema,
  slug: projectSlugSchema.optional(),
  description: projectDescriptionSchema.optional(),
})
export type CreateProject = z.infer<typeof createProjectSchema>

/**
 * `PATCH /projects/:projectId`: a merge-patch. `description: null` clears it,
 * and `archived` sets or clears `archived_at` — there is no state column and
 * no `/archive` verb.
 */
export const updateProjectSchema = z
  .strictObject({
    name: nameSchema,
    slug: projectSlugSchema,
    description: projectDescriptionSchema.nullable(),
    archived: z.boolean(),
  })
  .partial()
export type UpdateProject = z.infer<typeof updateProjectSchema>

/** `GET /workspaces/:workspaceId/projects`: archived Projects only on request. */
export const listProjectsQuerySchema = pageQuerySchema.extend({
  include_archived: queryFlagSchema.default(false),
})
export type ListProjectsQuery = z.infer<typeof listProjectsQuerySchema>
