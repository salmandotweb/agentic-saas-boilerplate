import { z } from "zod"

import { ID_PREFIXES } from "../types/ids.js"
import {
  idSchema,
  nameSchema,
  pageQuerySchema,
  timestampSchema,
} from "./common.js"

/**
 * __Human__: a named thing a Workspace owns, with a create, a list, a
 * detail, a patch and a delete. These are the `__snakes__` table's columns
 * (the registry's tie-break); add a field here, to the table and to the DTO
 * in one change.
 */
export const __camel__Schema = z.strictObject({
  id: idSchema(ID_PREFIXES.__camel__),
  workspace_id: idSchema(ID_PREFIXES.workspace),
  name: nameSchema,
  /** Null once the creating account is gone. */
  created_by: idSchema(ID_PREFIXES.user).nullable(),
  created_at: timestampSchema,
  updated_at: timestampSchema,
})
export type __Pascal__ = z.infer<typeof __camel__Schema>

/** `POST /workspaces/:workspaceId/__kebabs__`. */
export const create__Pascal__Schema = z.strictObject({
  name: nameSchema,
})
export type Create__Pascal__ = z.infer<typeof create__Pascal__Schema>

/** `PATCH /__kebabs__/:__camel__Id`: a merge-patch; an absent key stays. */
export const update__Pascal__Schema = z
  .strictObject({
    name: nameSchema,
  })
  .partial()
export type Update__Pascal__ = z.infer<typeof update__Pascal__Schema>

/** `GET /workspaces/:workspaceId/__kebabs__`: one keyset page. */
export const list__Pascals__QuerySchema = pageQuerySchema
export type List__Pascals__Query = z.infer<typeof list__Pascals__QuerySchema>
