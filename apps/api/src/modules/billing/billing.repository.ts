import { Injectable } from "@nestjs/common"
import { and, eq, isNull } from "drizzle-orm"

import { tenantDb } from "../../common/tenant/tenant.storage.js"
import type { TenantDb } from "../../database/database.types.js"
import {
  billingEvents,
  type WorkspaceRow,
  workspaces,
} from "../../database/schema/index.js"
import { planOf } from "../workspaces/core/plan-limits.js"
import type { BillingChange, StoredBilling } from "./core/billing-state.js"

/** A Workspace's plan and billing columns: all billing reads of it. */
export type WorkspaceBillingRow = Pick<
  WorkspaceRow,
  | "id"
  | "plan"
  | "billingCustomerId"
  | "billingSubscriptionId"
  | "billingStatus"
  | "billingInterval"
  | "currentPeriodEnd"
>

/** The row as the decisions in `core/billing-state.ts` read it. */
export function storedOf(row: WorkspaceBillingRow): StoredBilling {
  return {
    plan: planOf(row.plan),
    customerId: row.billingCustomerId,
    subscriptionId: row.billingSubscriptionId,
    status: row.billingStatus,
  }
}

const BILLING_COLUMNS = {
  id: workspaces.id,
  plan: workspaces.plan,
  billingCustomerId: workspaces.billingCustomerId,
  billingSubscriptionId: workspaces.billingSubscriptionId,
  billingStatus: workspaces.billingStatus,
  billingInterval: workspaces.billingInterval,
  currentPeriodEnd: workspaces.currentPeriodEnd,
}

/**
 * Billing's reads and writes inside a Workspace's scope (architecture 11):
 * the request's, for `GET …/billing` and the checks before a checkout or the
 * portal, and the worker's, which applies an event in the Workspace it
 * concerns. Every statement reads the scope's transaction (`tenantDb()`), so
 * `workspace_isolation` and `billing_event_scope` hold it to that Workspace.
 */
@Injectable()
export class BillingRepository {
  private get db(): TenantDb {
    return tenantDb()
  }

  async find(workspaceId: string): Promise<WorkspaceBillingRow | null> {
    const [row] = await this.db
      .select(BILLING_COLUMNS)
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1)
    return row ?? null
  }

  /**
   * The same, with the row held for the rest of the scope (`FOR NO KEY
   * UPDATE`, as `WorkspacesRepository.lockPlan` holds it): every apply takes
   * the Workspace's row first, so two events for it apply one after the
   * other and the second reads what the first wrote, and a write that
   * checks a plan limit meanwhile counts against the plan it ends on.
   */
  async lock(workspaceId: string): Promise<WorkspaceBillingRow | null> {
    const [row] = await this.db
      .select(BILLING_COLUMNS)
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1)
      .for("no key update")
    return row ?? null
  }

  async apply(workspaceId: string, change: BillingChange): Promise<void> {
    await this.db
      .update(workspaces)
      .set({ ...change, updatedAt: new Date() })
      .where(eq(workspaces.id, workspaceId))
  }

  /**
   * Takes an unassigned, unapplied event for the scope's Workspace and marks
   * it applied — true when this scope took it, false when another apply
   * already had, in which case the caller writes nothing. The row stays
   * locked until the scope commits, so no second apply takes it meanwhile.
   */
  async claimEvent(eventId: string, workspaceId: string): Promise<boolean> {
    const claimed = await this.db
      .update(billingEvents)
      .set({ workspaceId, processedAt: new Date() })
      .where(
        and(
          eq(billingEvents.id, eventId),
          isNull(billingEvents.workspaceId),
          isNull(billingEvents.processedAt)
        )
      )
      .returning({ id: billingEvents.id })
    return claimed.length > 0
  }
}
