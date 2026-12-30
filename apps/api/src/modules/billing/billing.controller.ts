import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  UseInterceptors,
} from "@nestjs/common"
import { ApiCookieAuth, ApiOperation, ApiParam, ApiTags } from "@nestjs/swagger"
import {
  type Billing,
  type BillingRedirect,
  billingRedirectSchema,
  billingSchema,
  type CreateCheckout,
  createCheckoutSchema,
  envelopeSchema,
} from "@acme/shared/schemas"

import { Auth } from "../../common/auth/auth.decorator.js"
import { CurrentWorkspace } from "../../common/auth/current-workspace.decorator.js"
import { Roles } from "../../common/auth/roles.decorator.js"
import { type Envelope, envelope } from "../../common/http/response-envelope.js"
import {
  ApiZodBody,
  ApiZodResponse,
  ZodBodyPipe,
} from "../../common/pipes/zod-body.pipe.js"
import { ApiProblems } from "../../common/problems/problem-details.dto.js"
import { RouteClass } from "../../common/route-class.decorator.js"
import { RequireAfterCommit } from "../../common/tenant/require-after-commit.decorator.js"
import { TenantTransactionInterceptor } from "../../common/tenant/tenant-transaction.interceptor.js"
import type { WorkspaceContext } from "../../common/tenant/workspace-context.js"
import { BillingService } from "./billing.service.js"

const WORKSPACE_PARAM = {
  name: "workspaceId",
  example: "ws_01j9xk3m4np6q7r8s9t0v1w2x3",
}

/**
 * Billing (scope 06, architecture 11): a Workspace's plan and subscription,
 * which every Member reads, and — for the owner — the provider's two hosted
 * pages, checkout and the customer portal. Neither route changes the plan:
 * the provider's webhook does, once it has taken the money (ADR-011). Both
 * ask the provider for their link once the request's transaction has
 * committed (`@RequireAfterCommit()`; `BillingService`), so a link the
 * provider did not give fails the request instead of answering an empty one.
 */
@ApiTags("billing")
@ApiCookieAuth()
@Auth("session")
@ApiParam(WORKSPACE_PARAM)
@ApiProblems(HttpStatus.UNAUTHORIZED, HttpStatus.NOT_FOUND)
@UseInterceptors(TenantTransactionInterceptor)
@Controller("workspaces/:workspaceId/billing")
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get()
  @RouteClass("detail")
  @ApiOperation({
    operationId: "billing_get",
    summary: "The workspace's plan and subscription",
    description:
      "Any member. `status` is where the subscription stands as the provider's webhooks last reported it (`none` before the first), `current_period_end` when its paid period renews or ends, `has_customer` whether the billing portal can open, and `configured` whether this deployment has billing set up at all.",
  })
  @ApiZodResponse(envelopeSchema(billingSchema))
  @ApiProblems(HttpStatus.UNPROCESSABLE_ENTITY)
  async get(
    @CurrentWorkspace() scope: WorkspaceContext
  ): Promise<Envelope<Billing>> {
    return envelope(await this.billing.overview(scope))
  }

  @Post("checkout")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.CREATED)
  @Roles("owner")
  @RequireAfterCommit()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    operationId: "billing_checkout",
    summary: "Start a hosted checkout for Pro",
    description:
      "The owner. The body is `createCheckoutSchema`, `{ plan: \"pro\", interval }`. Creates a fresh checkout at the payment provider and answers its URL, which returns to Settings → Billing with `?checkout=done&workspace=<ws_ id>`; the plan changes when the provider's webhook reports the subscription paid, never on this request. 409 `conflict` unless the workspace is on Free with no subscription that may still charge; 409 `provider_unavailable` when billing is not set up; 503 when the provider does not answer. Not keyed: a retry starts another checkout, and nothing is charged until the owner pays on the provider's page.",
  })
  @ApiZodBody(createCheckoutSchema)
  @ApiZodResponse(envelopeSchema(billingRedirectSchema), HttpStatus.CREATED)
  @ApiProblems(
    HttpStatus.FORBIDDEN,
    HttpStatus.CONFLICT,
    HttpStatus.UNPROCESSABLE_ENTITY,
    HttpStatus.SERVICE_UNAVAILABLE
  )
  async checkout(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Body(new ZodBodyPipe(createCheckoutSchema)) body: CreateCheckout
  ): Promise<Envelope<BillingRedirect>> {
    return envelope(await this.billing.checkout(scope, body))
  }

  @Post("portal")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.OK)
  @Roles("owner")
  @RequireAfterCommit()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    operationId: "billing_portal",
    summary: "Open the billing portal",
    description:
      "The owner. Answers a customer portal session's URL, where the card, the invoices, monthly or yearly and cancelling live; it returns to Settings → Billing. 409 `conflict` before the workspace's first checkout has made it a customer; 409 `provider_unavailable` when billing is not set up; 503 when the provider does not answer.",
  })
  @ApiZodResponse(envelopeSchema(billingRedirectSchema))
  @ApiProblems(
    HttpStatus.FORBIDDEN,
    HttpStatus.CONFLICT,
    HttpStatus.UNPROCESSABLE_ENTITY,
    HttpStatus.SERVICE_UNAVAILABLE
  )
  async portal(
    @CurrentWorkspace() scope: WorkspaceContext
  ): Promise<Envelope<BillingRedirect>> {
    return envelope(await this.billing.portal(scope))
  }
}
