import { Injectable } from "@nestjs/common"
import { and, eq, isNull, sql } from "drizzle-orm"

import type { Database } from "../../database/database.types.js"
import { InjectDatabase } from "../../database/inject-database.decorator.js"
import {
  type BillingEventRow,
  billingEvents,
} from "../../database/schema/index.js"

/**
 * `billing_events` before any Workspace is known, on the root pool — a
 * root-pool exception of architecture 02 § Invariants (`ROOT_POOL_EXCEPTIONS`
 * in `eslint.config.js`, `EXCEPTIONS` in `repositories.spec.ts`): the
 * webhook stores an event here with no session and no scope, and the worker
 * reads it back and asks which Workspace it concerns before it can open that
 * Workspace's scope.
 *
 * It runs as the runtime role all the same, which `billing_event_scope` lets
 * see an event only while it is unassigned (architecture 11): nothing here
 * can read or change an event a Workspace has taken. Taking one — setting its
 * `workspace_id` and `processed_at` — is `BillingRepository.claimEvent`'s, in
 * the Workspace's own scope.
 */
@Injectable()
export class BillingEventsRepository {
  constructor(@InjectDatabase() private readonly root: Database) {}

  /**
   * Stores an event under its `webhook-id`, once: true when this call
   * stored it, false when it already was — a redelivery.
   */
  async insert(event: {
    id: string
    type: string
    payload: Record<string, unknown>
  }): Promise<boolean> {
    const stored = await this.root
      .insert(billingEvents)
      .values(event)
      .onConflictDoNothing({ target: billingEvents.id })
      .returning({ id: billingEvents.id })
    return stored.length > 0
  }

  /**
   * An event stored and not yet applied — so unassigned, which is what the
   * policy lets this handle see — or null: applied already, taken by a
   * Workspace, or never stored.
   */
  async findPending(id: string): Promise<BillingEventRow | null> {
    const [row] = await this.root
      .select()
      .from(billingEvents)
      .where(
        and(
          eq(billingEvents.id, id),
          isNull(billingEvents.workspaceId),
          isNull(billingEvents.processedAt)
        )
      )
      .limit(1)
    return row ?? null
  }

  /**
   * Settles an event no Workspace could be found for: applied, and left
   * unassigned, so it is kept for the record and never applied again.
   */
  async settleUnassigned(id: string): Promise<void> {
    await this.root
      .update(billingEvents)
      .set({ processedAt: new Date() })
      .where(
        and(
          eq(billingEvents.id, id),
          isNull(billingEvents.workspaceId),
          isNull(billingEvents.processedAt)
        )
      )
  }

  /**
   * The Workspace that holds a subscription, else a customer
   * (`acme_private.workspace_for_billing`, a security-definer lookup): how
   * an event whose checkout named no Workspace finds one.
   */
  async workspaceFor(
    subscriptionId: string | null,
    customerId: string | null
  ): Promise<string | null> {
    if (subscriptionId === null && customerId === null) return null
    const { rows } = await this.root.execute<{ id: string }>(
      sql`select id from acme_private.workspace_for_billing(${subscriptionId}::text, ${customerId}::text)`
    )
    return rows[0]?.id ?? null
  }
}
