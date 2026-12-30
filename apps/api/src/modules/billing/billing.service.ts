import { Injectable } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import type { BillingInterval } from "@acme/shared/constants/enums"
import type {
  Billing,
  BillingRedirect,
  CreateCheckout,
} from "@acme/shared/schemas"
import { ID_PREFIXES } from "@acme/shared/types/ids"

import { wireId } from "../../common/http/wire-id.js"
import { Problems } from "../../common/problems/problem.exception.js"
import { afterTenantCommit } from "../../common/tenant/tenant.storage.js"
import type { WorkspaceContext } from "../../common/tenant/workspace-context.js"
import type { Env } from "../../config/env.js"
import { can } from "../workspaces/core/roles.js"
import { billingConfig } from "./billing.config.js"
import {
  BillingRepository,
  storedOf,
  type WorkspaceBillingRow,
} from "./billing.repository.js"
import { checkoutRefusal } from "./core/billing-state.js"
import { billingNotSetUp, DodoPaymentsClient } from "./dodo-payments.client.js"
import { DodoPaymentsError } from "./dodo-payments.types.js"
import { toBillingDto, toBillingRedirectDto } from "./dto/billing.dto.js"
import { WorkspaceReferences } from "./workspace-references.js"

/**
 * Billing on a request (scope 06, architecture 11): a Workspace's plan and
 * subscription for any Member, and for the owner the two hosted pages —
 * the provider's checkout, to buy Pro, and its customer portal, to change or
 * cancel it. Nothing here changes a plan: the provider's webhook does, once
 * it has taken the money (ADR-011), and the worker applies it.
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly repository: BillingRepository,
    private readonly dodo: DodoPaymentsClient,
    private readonly references: WorkspaceReferences,
    private readonly config: ConfigService<Env, true>
  ) {}

  /** `GET …/billing`: every Member reads it. */
  async overview(scope: WorkspaceContext): Promise<Billing> {
    return toBillingDto(await this.find(scope), this.dodo.configured())
  }

  /**
   * `POST …/billing/checkout`: a fresh hosted checkout for Pro, monthly or
   * yearly, which returns to Settings → Billing with `?checkout=done` and
   * the Workspace's `ws_` id — the owner only, and only from Free with no
   * subscription that may still charge (`checkoutRefusal`), so a second one
   * never bills the Workspace twice. The session carries the Workspace's
   * signed reference in its metadata (`WorkspaceReferences`), which is how
   * the webhook names it.
   */
  async checkout(
    scope: WorkspaceContext,
    input: CreateCheckout
  ): Promise<BillingRedirect> {
    this.assertMayManage(scope)
    if (!this.dodo.configured()) throw billingNotSetUp()
    const row = await this.find(scope)
    const refusal = checkoutRefusal(storedOf(row))
    if (refusal) throw Problems.conflict(refusal)
    const interval: BillingInterval = input.interval
    const workspace = wireId(ID_PREFIXES.workspace, scope.workspaceId)
    return this.redirectOnceCommitted("checkout", async () => {
      const session = await this.dodo.createCheckout({
        interval,
        metadata: { ...this.references.sign(workspace) },
        customerId: row.billingCustomerId,
        returnUrl: this.returnUrl({
          ...billingConfig.checkoutReturnQuery,
          [billingConfig.checkoutReturnWorkspaceParam]: workspace,
        }),
      })
      return session.url
    })
  }

  /**
   * `POST …/billing/portal`: the provider's customer portal, where the owner
   * changes the card, reads invoices, switches between monthly and yearly or
   * cancels — the owner only, once the provider knows the Workspace as a
   * customer, which its first checkout makes it.
   */
  async portal(scope: WorkspaceContext): Promise<BillingRedirect> {
    this.assertMayManage(scope)
    if (!this.dodo.configured()) throw billingNotSetUp()
    const row = await this.find(scope)
    const customerId = row.billingCustomerId
    if (customerId === null) {
      throw Problems.conflict(
        "This workspace has no billing account yet. Upgrade to Pro to open one."
      )
    }
    return this.redirectOnceCommitted("portal", () =>
      this.dodo.createPortal(customerId, this.returnUrl())
    )
  }

  private async find(scope: WorkspaceContext): Promise<WorkspaceBillingRow> {
    const row = await this.repository.find(scope.workspaceId)
    if (!row) throw Problems.notFound("Workspace not found.")
    return row
  }

  /** The route's owner floor, and the domain's rule behind it. */
  private assertMayManage(scope: WorkspaceContext): void {
    if (!can(scope.role, "workspace:billing")) {
      throw Problems.forbidden("Only the owner can manage billing.")
    }
  }

  /**
   * A hosted page's link, asked of the provider once the request's tenant
   * transaction has committed — `OutboundHttp` never runs inside a scope,
   * whose pooled connection it would hold across the call (architecture 02)
   * — and before the response is written: `TenantScopes.run` awaits each
   * `afterTenantCommit` callback before it hands the handler's answer on,
   * and the routes' `@RequireAfterCommit()` makes a failed call the
   * request's failure rather than an empty link. The transaction only read,
   * so nothing waits on it.
   */
  private redirectOnceCommitted(
    page: "checkout" | "portal",
    open: () => Promise<string>
  ): BillingRedirect {
    const redirect: BillingRedirect = { url: "" }
    afterTenantCommit(async () => {
      try {
        redirect.url = toBillingRedirectDto({ url: await open() }).url
      } catch (error) {
        if (!(error instanceof DodoPaymentsError)) throw error
        throw Problems.upstreamUnavailable(
          page === "checkout"
            ? "The payment provider could not start a checkout. Try again in a minute."
            : "The payment provider could not open the billing portal. Try again in a minute.",
          error
        )
      }
    })
    return redirect
  }

  /** Settings → Billing on the web, where both hosted pages return. */
  private returnUrl(query: Record<string, string> = {}): string {
    const url = new URL(
      billingConfig.returnPath,
      this.config.get("APP_URL", { infer: true })
    )
    for (const [name, value] of Object.entries(query)) {
      url.searchParams.set(name, value)
    }
    return url.toString()
  }
}
