import { z } from "zod"

import { ACTOR_TYPE, AUDIT_EVENT } from "../constants/enums.js"
import { ID_PREFIXES } from "../types/ids.js"
import {
  actorSchema,
  idSchema,
  metadataSchema,
  pageQuerySchema,
  timestampSchema,
  WINDOW_ORDER_ISSUE,
  windowBoundSchema,
  windowInOrder,
} from "./common.js"

/**
 * One row of the append-only audit log (scope 04, ADR-009): who did what in
 * a Workspace, and when. Rows are never updated and never deleted; a
 * correction is another row. The shape follows the `audit_events` table
 * column for column, with the actor nested for the wire.
 */
export const auditEventSchema = z.strictObject({
  id: idSchema(ID_PREFIXES.auditEvent),
  workspace_id: idSchema(ID_PREFIXES.workspace),
  event: z.enum(AUDIT_EVENT),
  /**
   * The `actor_type` and `actor_id` columns. `display_name` is denormalised:
   * the log has to stay readable after the account or the token is gone.
   */
  actor: actorSchema,
  /**
   * Event-specific detail: ids, the role before and after, a plan name —
   * never a secret and never personal data such as an email address, which
   * the log would keep after its owner asked to be forgotten.
   */
  payload: metadataSchema,
  created_at: timestampSchema,
})
export type AuditEventEntry = z.infer<typeof auditEventSchema>

/**
 * `GET /workspaces/:workspaceId/audit-events`: newest first, filtered by
 * event, by actor (a type, or one User or token) and by a window, `from`
 * inclusive and `to` exclusive.
 */
export const listAuditEventsQuerySchema = pageQuerySchema
  .extend({
    event: z.enum(AUDIT_EVENT).optional(),
    actor: z
      .union([
        z.enum(ACTOR_TYPE),
        idSchema(ID_PREFIXES.user),
        idSchema(ID_PREFIXES.serviceToken),
      ])
      .optional(),
    from: windowBoundSchema.optional(),
    to: windowBoundSchema.optional(),
  })
  .refine(windowInOrder, WINDOW_ORDER_ISSUE)
export type ListAuditEventsQuery = z.infer<typeof listAuditEventsQuerySchema>
