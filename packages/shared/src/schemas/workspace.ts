import { z } from "zod"

import { PLAN } from "../constants/enums.js"
import { ID_PREFIXES } from "../types/ids.js"
import { idSchema, nameSchema, slugSchema, timestampSchema } from "./common.js"

/**
 * The tenant. Everything else in the product hangs off exactly one Workspace.
 * Its slug names it in the switcher and in invitations, and is never a path
 * segment (ADR-006): routes are flat. A slug in `RESERVED_SLUGS` is still
 * refused, by the API with `409 conflict` (scope 02), not here — one list, one answer, whichever reserved word was sent.
 */
export const workspaceSlugSchema = slugSchema

export const workspaceSchema = z.strictObject({
  id: idSchema(ID_PREFIXES.workspace),
  name: nameSchema,
  slug: workspaceSlugSchema,
  plan: z.enum(PLAN),
  owner_id: idSchema(ID_PREFIXES.user),
  created_at: timestampSchema,
  updated_at: timestampSchema,
})
export type Workspace = z.infer<typeof workspaceSchema>

/** Body of `POST /api/v1/workspaces`; the slug is derived when omitted. */
export const createWorkspaceSchema = z.strictObject({
  name: nameSchema,
  slug: workspaceSlugSchema.optional(),
})
export type CreateWorkspace = z.infer<typeof createWorkspaceSchema>

export const updateWorkspaceSchema = createWorkspaceSchema.partial()
export type UpdateWorkspace = z.infer<typeof updateWorkspaceSchema>

/**
 * Body of `POST /api/v1/workspaces/:workspaceId/transfer`: the Member who
 * becomes the `owner`, by their User id (a Member has no id of its own).
 * The caller, the owner until then, becomes an `admin`.
 */
export const transferWorkspaceSchema = z.strictObject({
  user_id: idSchema(ID_PREFIXES.user),
})
export type TransferWorkspace = z.infer<typeof transferWorkspaceSchema>
