import { Injectable } from "@nestjs/common"
import { and, eq, gt, inArray, lte, sql } from "drizzle-orm"

import type { TenantDb } from "../../database/database.types.js"
import {
  type IdempotencyKeyRow,
  idempotencyKeys,
} from "../../database/schema/index.js"
import { tenantDb } from "../tenant/tenant.storage.js"

/** A response field's name, as `forgetAbout` writes it into a JSON path. */
const FIELD = /^[a-z][a-z0-9_]*$/

/** How JSON text writes a NUL character: six characters, none of them NUL. */
const NUL_ESCAPE = String.raw`\u0000`

/** What a request stores against its key once its handler has answered. */
export interface StoredAnswer {
  workspaceId: string
  key: string
  requestHash: string
  responseStatus: number
  /** Null for a response with no body. */
  responseBody: unknown
  expiresAt: Date
}

/**
 * `idempotency_keys`, `common`'s one table, in the request's tenant
 * transaction (architecture 03 § Repositories): never a second connection,
 * so the stored answer commits or rolls back with the change it answers
 * (architecture 04 § Idempotency).
 */
@Injectable()
export class IdempotencyRepository {
  async pruneExpired(
    workspaceId: string,
    now: Date,
    batchSize: number
  ): Promise<number> {
    const expired = this.db
      .select({ id: idempotencyKeys.id })
      .from(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.workspaceId, workspaceId),
          lte(idempotencyKeys.expiresAt, now)
        )
      )
      .limit(batchSize)
    const deleted = await this.db
      .delete(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.workspaceId, workspaceId),
          inArray(idempotencyKeys.id, expired),
          lte(idempotencyKeys.expiresAt, now)
        )
      )
      .returning({ id: idempotencyKeys.id })
    return deleted.length
  }
  /**
   * Forgets the Workspace's stored answers about one item, and says how many
   * went: those whose body holds, at any depth, an object with `wireId` — the
   * item's id as the wire carries it — under one of `fields`. `id` is the
   * item itself; a field such as `conversation_id` is what belongs to it.
   *
   * A stored answer is a route's whole response. It is replayed for
   * `idempotencyKeyTtlHours` and its row stays until it is pruned, so it
   * outlives the rows it describes: an item whose deletion must leave no copy
   * of its content calls this in the deletion's own transaction. Expired
   * answers go with the live ones. A forgotten key is a new one — its request
   * runs again, and finds the item gone.
   */
  async forgetAbout(
    workspaceId: string,
    wireId: string,
    fields: readonly string[]
  ): Promise<number> {
    if (fields.length === 0 || fields.some((field) => !FIELD.test(field))) {
      throw new Error(`Not field names: ${fields.join(", ")}`)
    }
    const named = fields.map((field) => `@.${field} == $id`).join(" || ")
    const path = `$.** ? (${named})`
    const body = idempotencyKeys.responseBody
    const forgotten = await this.db
      .delete(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.workspaceId, workspaceId),
          // The column is `json`, kept byte for byte; the path needs `jsonb`,
          // which cannot hold a string with a NUL escape and would fail the
          // whole deletion on one. Such a body is matched as text instead, by
          // the id as a whole string — coarser, and it errs towards forgetting.
          sql`case
            when ${body} is null then false
            when strpos(${body}::text, ${NUL_ESCAPE}) > 0
              then strpos(${body}::text, ${JSON.stringify(wireId)}) > 0
            else jsonb_path_exists(${body}::jsonb, ${path}::jsonpath, jsonb_build_object('id', ${wireId}::text))
          end`
        )
      )
      .returning({ id: idempotencyKeys.id })
    return forgotten.length
  }

  /** The scope's transaction (architecture 03 § Repositories). */
  private get db(): TenantDb {
    return tenantDb()
  }

  /**
   * Takes the key for the rest of the transaction, or false when another
   * transaction holds it — a request with this key still in flight. A
   * transaction-scoped advisory lock, not a row lock: the row is written only
   * once the handler has answered, and a second request must learn at once
   * that the first is running rather than wait on it holding a connection. Two
   * keys whose lock names hash alike only make the later one retry.
   */
  async hold(workspaceId: string, key: string): Promise<boolean> {
    const lock = `idempotency_keys:${workspaceId}:${key}`
    const { rows } = await this.db.execute<{ held: boolean }>(
      sql`select pg_try_advisory_xact_lock(hashtextextended(${lock}, 0)) as held`
    )
    return rows[0]?.held === true
  }

  /** The key's stored answer while it is still replayed at `now`, or null. */
  async findLive(
    workspaceId: string,
    key: string,
    now: Date
  ): Promise<IdempotencyKeyRow | null> {
    const [row] = await this.db
      .select()
      .from(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.workspaceId, workspaceId),
          eq(idempotencyKeys.key, key),
          gt(idempotencyKeys.expiresAt, now)
        )
      )
      .limit(1)
    return row ?? null
  }

  /**
   * Stores the answer, taking over the key's row when it expired by `now`.
   * Called under `hold`, after `findLive` found nothing live, so a row it
   * cannot take is a fault, not a race.
   */
  async store(answer: StoredAnswer, now: Date): Promise<void> {
    const [row] = await this.db
      .insert(idempotencyKeys)
      .values(answer)
      .onConflictDoUpdate({
        target: [idempotencyKeys.workspaceId, idempotencyKeys.key],
        set: {
          requestHash: answer.requestHash,
          responseStatus: answer.responseStatus,
          responseBody: answer.responseBody,
          expiresAt: answer.expiresAt,
          createdAt: sql`now()`,
        },
        setWhere: lte(idempotencyKeys.expiresAt, now),
      })
      .returning({ id: idempotencyKeys.id })
    if (!row) {
      throw new Error(
        "idempotency_keys holds a live row for a key its holder found free"
      )
    }
  }
}
