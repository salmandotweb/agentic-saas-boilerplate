import { Module } from "@nestjs/common"

import { CoreModule } from "./core.module.js"
import { HealthModule } from "./health/health.module.js"
import { AiGenerationsWorkerModule } from "./modules/ai/ai-generations-worker.module.js"
import { ProviderAvailability } from "./modules/ai/provider-availability.js"
import { ProviderAvailabilityModule } from "./modules/ai/provider-availability.module.js"
import { BillingWorkerModule } from "./modules/billing/billing-worker.module.js"
import { ChatWorkerModule } from "./modules/chat/chat-worker.module.js"
import { MailWorkerModule } from "./modules/mail/mail-worker.module.js"
import { MaintenanceWorkerModule } from "./modules/maintenance/maintenance-worker.module.js"

/**
 * The background worker. Every `*-worker.module.ts` — the modules that
 * declare `@Processor` classes — is imported here and nowhere else, so queues
 * are consumed only by `dist/worker.js` (or by `dist/dev.js` in development).
 *
 * That single rule is what lets the API scale on request latency and the
 * worker on job throughput, from the same image.
 */
@Module({
  imports: [
    CoreModule,
    ProviderAvailabilityModule,
    HealthModule.forWorker(),
    MailWorkerModule,
    AiGenerationsWorkerModule,
    ChatWorkerModule,
    BillingWorkerModule,
    MaintenanceWorkerModule,
  ],
})
export class WorkerModule {
  constructor(providers: ProviderAvailability) {
    // Construction precedes lifecycle hooks, so a deployment whose
    // MODEL_PROVIDERS_CONFIGURED names a provider without its key fails
    // before any processor starts. Providers left out of the list are fine.
    providers.assertWorkerKeys()
  }
}
