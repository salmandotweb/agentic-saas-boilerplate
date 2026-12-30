import { Module } from "@nestjs/common"

import { OutboundHttpModule } from "../../common/http/outbound-http.module.js"
import { AuditModule } from "../audit/audit.module.js"
import { BillingEventsRepository } from "./billing-events.repository.js"
import { BillingEventsService } from "./billing-events.service.js"
import { BillingProcessor } from "./billing.processor.js"
import { BillingRepository } from "./billing.repository.js"
import { DodoPaymentsClient } from "./dodo-payments.client.js"
import { WorkspaceReferences } from "./workspace-references.js"

/**
 * Consumer side of billing: applies the provider's stored webhook events
 * (`BillingProcessor`), reading each subscription from the provider through
 * `OutboundHttp` and recording a plan change in the audit log. Imported by
 * `worker.module.ts` only.
 */
@Module({
  imports: [OutboundHttpModule, AuditModule],
  providers: [
    BillingProcessor,
    BillingEventsService,
    BillingEventsRepository,
    BillingRepository,
    DodoPaymentsClient,
    WorkspaceReferences,
  ],
})
export class BillingWorkerModule {}
