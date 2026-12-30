import {
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseInterceptors,
} from "@nestjs/common"
import { ApiBody, ApiHeader, ApiOperation, ApiTags } from "@nestjs/swagger"
import { envelopeSchema } from "@acme/shared/schemas"
import type { Request } from "express"

import { SignedWebhook } from "../../common/auth/signed-webhook.decorator.js"
import { type Envelope, envelope } from "../../common/http/response-envelope.js"
import { ApiZodResponse } from "../../common/pipes/zod-body.pipe.js"
import { ApiProblems } from "../../common/problems/problem-details.dto.js"
import { RouteClass } from "../../common/route-class.decorator.js"
import { TenantTransactionInterceptor } from "../../common/tenant/tenant-transaction.interceptor.js"
import {
  BillingWebhookService,
  type WebhookReceipt,
} from "./billing-webhook.service.js"
import { webhookReceiptSchema } from "./dto/billing.dto.js"

/**
 * Dodo Payments' webhook (architecture 11, § The webhook): server to
 * server, so `@SignedWebhook()` — public, with no CSRF pair — and
 * authenticated by the provider's signature over the raw body, which
 * `RAW_BODY_ROUTES` keeps as bytes for it (`common/body-parsers.ts`). The
 * guard scopes it to no Workspace, so `TenantTransactionInterceptor` opens
 * nothing: the event is stored before any Workspace is known, and applied
 * in the worker, in the Workspace's own scope.
 */
@ApiTags("billing")
@UseInterceptors(TenantTransactionInterceptor)
@Controller("webhooks/dodo")
export class DodoWebhookController {
  constructor(private readonly webhooks: BillingWebhookService) {}

  @Post()
  @SignedWebhook()
  @RouteClass("public")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: "billing_webhook",
    summary: "Receive a Dodo Payments webhook",
    description:
      "Called by the payment provider, never by a browser: no session and no `Origin` or `X-Requested-With`. The body is verified as Standard Webhooks signs it — `webhook-id`, `webhook-timestamp` within five minutes and a `v1` HMAC-SHA256 of the raw bytes under the endpoint's secret — then stored once under its `webhook-id` and queued for the worker, which applies it. A redelivery is answered 200 with `duplicate: true` and applied at most once. 401 on a bad signature, 422 on an authentic body that is no event, 409 `provider_unavailable` when billing is not set up, 413 past 256 KB.",
  })
  @ApiHeader({ name: "webhook-id", required: true })
  @ApiHeader({ name: "webhook-timestamp", required: true })
  @ApiHeader({ name: "webhook-signature", required: true })
  @ApiBody({
    description: "The provider's event, exactly as it signed it.",
    schema: { type: "object", additionalProperties: true },
  })
  @ApiZodResponse(envelopeSchema(webhookReceiptSchema))
  @ApiProblems(
    HttpStatus.UNAUTHORIZED,
    HttpStatus.CONFLICT,
    HttpStatus.PAYLOAD_TOO_LARGE,
    HttpStatus.UNPROCESSABLE_ENTITY,
    HttpStatus.TOO_MANY_REQUESTS
  )
  async receive(@Req() request: Request): Promise<Envelope<WebhookReceipt>> {
    // The raw reader keeps whatever arrived; nothing at all verifies as
    // nothing, and is refused as a bad signature like any other.
    const body: unknown = request.body
    const raw = Buffer.isBuffer(body) ? body : Buffer.alloc(0)
    return envelope(await this.webhooks.receive(raw, request.headers))
  }
}
