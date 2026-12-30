import { Injectable } from "@nestjs/common"
import { ACTOR_TYPE, type ActorType } from "@acme/shared/constants/enums"
import type { ListAuditEventsQuery } from "@acme/shared/schemas"
import { ID_PREFIXES, idToUuid } from "@acme/shared/types/ids"
import { PgTransaction } from "drizzle-orm/pg-core"

import { CursorCodec, type Paged } from "../../common/http/cursor.js"
import type { TenantDb } from "../../database/database.types.js"
import {
  type AuditEntryInput,
  auditEntryProblem,
  AuditRefusedError,
} from "./core/audit-entry.js"
import {
  type AuditFilters,
  type AuditReadRow,
  AuditRepository,
} from "./audit.repository.js"

/**
 * The only writer of `audit_events` (ADR-009), and its reader.
 *
 * `record(tx, entry)` takes the transaction that makes the change as its
 * first argument and writes inside it — never after it, never from a queue —
 * so the change and its record commit together or not at all. The handle is
 * checked to be a transaction, so the root pool, which would commit the event
 * with no change beside it, is refused like any other breach. A refused entry
 * throws `AuditRefusedError` before anything is written, which rolls the
 * caller's transaction back.
 */
@Injectable()
export class AuditService {
  constructor(
    private readonly repository: AuditRepository,
    private readonly cursors: CursorCodec
  ) {}

  async record(tx: TenantDb, entry: AuditEntryInput): Promise<void> {
    if (!(tx instanceof PgTransaction)) {
      throw new AuditRefusedError(
        "An audit event is written in the transaction of the change it records (ADR-009); the root pool is none."
      )
    }
    const problem = auditEntryProblem(entry)
    if (problem) throw new AuditRefusedError(problem)
    await this.repository.insert(tx, {
      workspaceId: entry.workspaceId,
      actorType: entry.actorType,
      actorId: entry.actorId,
      event: entry.event,
      payload: entry.payload ?? {},
    })
  }

  /** `GET /workspaces/:workspaceId/audit-events`: one page, newest first. */
  async list(
    workspaceId: string,
    query: ListAuditEventsQuery
  ): Promise<Paged<AuditReadRow>> {
    const { rows, nextCursor } = await this.cursors.read(
      [
        "audit_events",
        workspaceId,
        query.event ?? null,
        query.actor ?? null,
        query.from ?? null,
        query.to ?? null,
      ],
      query,
      (keyset) => this.repository.list(workspaceId, filtersOf(query), keyset),
      (row) => [row.cursorAt, row.id]
    )
    return { items: rows, nextCursor }
  }
}

/** `?actor=` is a type (`user`), one User (`usr_…`) or one token (`key_…`). */
function filtersOf(query: ListAuditEventsQuery): AuditFilters {
  const actor = query.actor
  const isType = !!actor && (ACTOR_TYPE as readonly string[]).includes(actor)
  return {
    event: query.event,
    actorType: isType ? (actor as ActorType) : undefined,
    actorId:
      !actor || isType
        ? undefined
        : actor.startsWith(`${ID_PREFIXES.user}_`)
          ? idToUuid(actor, ID_PREFIXES.user)
          : idToUuid(actor, ID_PREFIXES.serviceToken),
    from: query.from ? new Date(query.from) : undefined,
    to: query.to ? new Date(query.to) : undefined,
  }
}
