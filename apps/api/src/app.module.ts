import { Module } from "@nestjs/common"

import { CommonModule } from "./common/common.module.js"
import { CoreModule } from "./core.module.js"
import { HealthModule } from "./health/health.module.js"
import { AiGenerationsModule } from "./modules/ai/ai-generations.module.js"
import { AuditLogModule } from "./modules/audit/audit-log.module.js"
import { AuthModule } from "./modules/auth/auth.module.js"
import { BillingModule } from "./modules/billing/billing.module.js"
import { ChatModule } from "./modules/chat/chat.module.js"
import { ProjectsModule } from "./modules/projects/projects.module.js"
import { WorkspacesModule } from "./modules/workspaces/workspaces.module.js"

/**
 * The HTTP API. It produces jobs but never processes them — see
 * `worker.module.ts`, which is the only place a `@Processor` is registered.
 *
 * The order below is the order of the domain: an account, the Workspaces it
 * belongs to, what a Workspace holds, and the log of what happened there.
 * A new feature module joins the list here.
 */
@Module({
  imports: [
    CoreModule,
    CommonModule,
    HealthModule,
    AuthModule,
    WorkspacesModule,
    ProjectsModule,
    AiGenerationsModule,
    BillingModule,
    AuditLogModule,
    ChatModule,
  ],
})
export class AppModule {}
