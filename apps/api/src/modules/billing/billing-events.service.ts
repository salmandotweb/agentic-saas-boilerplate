import { Injectable, Logger } from "@nestjs/common"

import { TenantScopes } from "../../common/tenant/tenant-scopes.js"
import { tenantDb } from "../../common/tenant/tenant.storage.js"
import { AuditService } from "../audit/audit.service.js"
import { billingConfig } from "./billing.config.js"
import { BillingEventsRepository } from "./billing-events.repository.js"
import { BillingRepository, storedOf } from "./billing.repository.js"
import { decideBilling, eventSubjects } from "./core/billing-state.js"
import { DodoPaymentsClient } from "./dodo-payments.client.js"
import type { DodoSubscription } from "./dodo-payments.types.js"
import { WorkspaceReferences } from "./workspace-references.js"

/** How one event ended in its Workspace's scope. */
type Applied = "applied" | "unchanged" | "claimed" | "gone"

/**
 * Applies a stored billing event in the worker (architecture 11, § Applying
 * an event; ADR-011): the only code that changes a Workspace's plan on the
 * provider's word.
 *
 * 1. Read the event while it waits unapplied (`BillingEventsRepository`, on
 *    the root pool, before any scope); one already applied is done.
 * 2. For an event that names a subscription, ask the provider for that
 *    subscription as it stands now — outside every scope, since
 *    `OutboundHttp` holds no pooled connection across a call — so an event
 *    delivered late, twice or out of order applies the current state rather
 *    than the one it carried.
 * 3. Find the Workspace: the one the subscription's metadata (or the
 *    event's) names with a reference this deployment signed at the owner's
 *    checkout (`WorkspaceReferences`), else the one already holding the
 *    subscription or the customer (`workspace_for_billing`). An unsigned
 *    `workspace_id` — anyone who pays can set one — names nothing. None, or
 *    one since deleted, and the event is settled unassigned.
 * 4. In that Workspace's scope, in one transaction: take its row, take the
 *    event (`claimEvent` — an apply that finds it taken writes nothing),
 *    decide (`decideBilling`), write the plan and the billing columns, and
 *    record `workspace.plan_changed` as the `system` when the plan moved —
 *    so a change, its record and the event's settlement commit together.
 */
@Injectable()
export class BillingEventsService {
  private readonly logger = new Logger(BillingEventsService.name)

  constructor(
    private readonly events: BillingEventsRepository,
    private readonly repository: BillingRepository,
    private readonly dodo: DodoPaymentsClient,
    private readonly references: WorkspaceReferences,
    private readonly scopes: TenantScopes,
    private readonly audit: AuditService
  ) {}

  /** `items` is 1 when the event changed a Workspace's billing, else 0. */
  async apply(eventId: string): Promise<{ items: number }> {
    const event = await this.events.findPending(eventId)
    if (!event) return { items: 0 }
    const subjects = eventSubjects(event.payload)
    const subscription = subjects.subscriptionId
      ? await this.dodo.retrieveSubscription(subjects.subscriptionId)
      : null
    // A Workspace a reference names only when this deployment signed it;
    // else only one that already holds the subscription or the customer.
    const workspaceId =
      this.references.resolve(
        subscription?.metadata["workspace_id"],
        subscription?.metadata["workspace_sig"]
      ) ??
      this.references.resolve(
        subjects.workspaceId,
        subjects.workspaceSignature
      ) ??
      (await this.events.workspaceFor(
        subscription?.id ?? subjects.subscriptionId,
        subscription?.customerId ?? subjects.customerId
      ))

    const outcome: Applied = workspaceId
      ? await this.scopes.run(
          {
            workspaceId,
            statementTimeoutMs: billingConfig.applyStatementTimeoutMs,
          },
          () => this.applyIn(workspaceId, eventId, subscription)
        )
      : "gone"
    if (outcome === "gone") {
      await this.events.settleUnassigned(eventId)
      this.logger.warn(
        { event_id: eventId, event_type: event.type },
        "billing event concerns no workspace; settled unassigned"
      )
    }
    return { items: outcome === "applied" ? 1 : 0 }
  }

  private async applyIn(
    workspaceId: string,
    eventId: string,
    subscription: DodoSubscription | null
  ): Promise<Applied> {
    const row = await this.repository.lock(workspaceId)
    if (!row) return "gone"
    if (!(await this.repository.claimEvent(eventId, workspaceId))) {
      return "claimed"
    }
    if (!subscription) return "unchanged"

    const stored = storedOf(row)
    const decision = decideBilling(
      stored,
      subscription,
      this.dodo.intervalOf(subscription.productId)
    )
    if (!decision.apply) {
      this.logger.warn(
        {
          event_id: eventId,
          workspace_id: workspaceId,
          reason: decision.reason,
        },
        "billing event left the workspace as it was"
      )
      return "unchanged"
    }
    await this.repository.apply(workspaceId, decision.change)
    if (decision.change.plan !== stored.plan) {
      await this.audit.record(tenantDb(), {
        workspaceId,
        event: "workspace.plan_changed",
        actorType: "system",
        actorId: null,
        payload: { from_plan: stored.plan, to_plan: decision.change.plan },
      })
    }
    return "applied"
  }
}
