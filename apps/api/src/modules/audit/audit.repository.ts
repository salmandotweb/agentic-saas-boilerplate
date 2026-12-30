import { Injectable } from "@nestjs/common"
import type { ActorType, AuditEvent } from "@acme/shared/constants/enums"
import { and, eq, gte, lt, sql } from "drizzle-orm"

import { tenantDb } from "../../common/tenant/tenant.storage.js"
import type { TenantDb } from "../../database/database.types.js"
import {
  type Keyset,
  keysetAfter,
  keysetOrder,
  keysetTimestamp,
} from "../../database/keyset.js"
import {
  type AuditEventRow,
  auditEvents,
  type NewAuditEventRow,
  serviceTokens,
  users,
} from "../../database/schema/index.js"

export type { AuditEventRow }

export interface AuditFilters {
  event?: AuditEvent | undefined
  actorType?: ActorType | undefined
  actorId?: string | undefined
  /** Inclusive. */
  from?: Date | undefined
  /** Exclusive. */
  to?: Date | undefined
}

/** A row as the list reads it: the actor's name resolved, and the cursor time. */
export type AuditReadRow = AuditEventRow & {
  actorName: string
  cursorAt: string
}

/**
 * The one statement in the codebase that writes `audit_events`: an insert,
 * on the transaction the caller passes. There is no update and no delete
 * here or anywhere — `audit_events_no_update_delete` raises on both — and no
 * root `Database` either, because an event is only ever written in the
 * transaction of the change it records (ADR-009).
 */
@Injectable()
export class AuditRepository {
  async insert(tx: TenantDb, row: NewAuditEventRow): Promise<void> {
    await tx.insert(auditEvents).values(row)
  }

  /**
   * A page of the scope's Workspace's events, newest first. The actor's name
   * is read now rather than stored: a User's is theirs to change, and an
   * account that is gone reads as "Former member".
   */
  async list(
    workspaceId: string,
    filters: AuditFilters,
    page: Keyset
  ): Promise<AuditReadRow[]> {
    const order = [auditEvents.createdAt, auditEvents.id]
    const rows = await tenantDb()
      .select({
        event: auditEvents,
        actorName: sql<string>`case
          when ${auditEvents.actorType} = 'system' then 'System'
          when ${auditEvents.actorType} = 'user' then coalesce(${users.name}, 'Former member')
          else coalesce(${serviceTokens.name}, 'Deleted token') end`,
        cursorAt: keysetTimestamp(auditEvents.createdAt),
      })
      .from(auditEvents)
      .leftJoin(
        users,
        and(
          eq(users.id, auditEvents.actorId),
          eq(auditEvents.actorType, "user")
        )
      )
      .leftJoin(
        serviceTokens,
        and(
          eq(serviceTokens.id, auditEvents.actorId),
          eq(serviceTokens.workspaceId, workspaceId),
          eq(auditEvents.actorType, "service_token")
        )
      )
      .where(
        and(
          eq(auditEvents.workspaceId, workspaceId),
          filters.event ? eq(auditEvents.event, filters.event) : undefined,
          filters.actorType
            ? eq(auditEvents.actorType, filters.actorType)
            : undefined,
          filters.actorId
            ? eq(auditEvents.actorId, filters.actorId)
            : undefined,
          filters.from ? gte(auditEvents.createdAt, filters.from) : undefined,
          filters.to ? lt(auditEvents.createdAt, filters.to) : undefined,
          keysetAfter(order, page.after, "desc")
        )
      )
      .orderBy(...keysetOrder(order, "desc"))
      .limit(page.take)
    return rows.map((row) => ({
      ...row.event,
      actorName: row.actorName,
      cursorAt: row.cursorAt,
    }))
  }
}
