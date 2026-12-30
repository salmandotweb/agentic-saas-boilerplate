import { type AuditEventEntry, auditEventSchema } from "@acme/shared/schemas"
import { ID_PREFIXES, type IdPrefix } from "@acme/shared/types/ids"

import { wireId, wireIdOrNull } from "../../../common/http/wire-id.js"
import type { AuditReadRow } from "../audit.repository.js"

/**
 * The payload keys that hold an id, and the prefix each is rendered with, so
 * a client never meets a bare UUID. A new event that carries a new id adds
 * its key here.
 */
const PAYLOAD_IDS: Record<string, IdPrefix> = {
  workspace_id: ID_PREFIXES.workspace,
  user_id: ID_PREFIXES.user,
  invitation_id: ID_PREFIXES.invitation,
  project_id: ID_PREFIXES.project,
  token_id: ID_PREFIXES.serviceToken,
  conversation_id: ID_PREFIXES.conversation,
}

/** A row as the wire renders it, checked against the shared schema. */
export function toAuditEventDto(row: AuditReadRow): AuditEventEntry {
  const payload = Object.fromEntries(
    Object.entries(row.payload).map(([key, value]) => {
      const prefix = PAYLOAD_IDS[key]
      return [
        key,
        prefix && typeof value === "string" ? wireId(prefix, value) : value,
      ]
    })
  )
  return auditEventSchema.parse({
    id: wireId(ID_PREFIXES.auditEvent, row.id),
    workspace_id: wireId(ID_PREFIXES.workspace, row.workspaceId),
    event: row.event,
    actor: {
      type: row.actorType,
      id:
        row.actorType === "system"
          ? null
          : wireIdOrNull(
              row.actorType === "user"
                ? ID_PREFIXES.user
                : ID_PREFIXES.serviceToken,
              row.actorId
            ),
      display_name: row.actorName,
    },
    payload,
    created_at: row.createdAt.toISOString(),
  })
}
