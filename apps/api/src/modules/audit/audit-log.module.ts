import { Module } from "@nestjs/common"

import { WorkspacesModule } from "../workspaces/workspaces.module.js"
import { AuditLogController } from "./audit.controller.js"
import { AuditModule } from "./audit.module.js"

/**
 * `GET /workspaces/:workspaceId/audit-events`: the log's one route, apart
 * from `AuditModule` so it can ask `WorkspacesService` whether the plan
 * includes the log without making the two modules import each other.
 */
@Module({
  imports: [AuditModule, WorkspacesModule],
  controllers: [AuditLogController],
})
export class AuditLogModule {}
