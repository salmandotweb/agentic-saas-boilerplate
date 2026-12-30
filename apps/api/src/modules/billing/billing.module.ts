import { Module } from "@nestjs/common"

import { OutboundHttpModule } from "../../common/http/outbound-http.module.js"
import { BillingController } from "./billing.controller.js"
import { BillingEventsRepository } from "./billing-events.repository.js"
import { BillingRepository } from "./billing.repository.js"
import { BillingService } from "./billing.service.js"
import { BillingWebhookService } from "./billing-webhook.service.js"
import { DodoPaymentsClient } from "./dodo-payments.client.js"
import { WorkspaceReferences } from "./workspace-references.js"
import { DodoWebhookController } from "./dodo-webhook.controller.js"

/**
 * Billing on the HTTP side (scope 06, architecture 11): `GET …/billing`,
 * the owner's checkout and portal, which call the provider through
 * `OutboundHttp`, and the provider's webhook, which stores an event and
 * queues it. Producer only: the events are applied by
 * `BillingWorkerModule`, in the worker.
 */
@Module({
  imports: [OutboundHttpModule],
  controllers: [BillingController, DodoWebhookController],
  providers: [
    BillingService,
    BillingRepository,
    BillingWebhookService,
    BillingEventsRepository,
    DodoPaymentsClient,
    WorkspaceReferences,
  ],
})
export class BillingModule {}
