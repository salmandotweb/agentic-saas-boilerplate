import { Module } from "@nestjs/common"

import { AuditRepository } from "./audit.repository.js"
import { AuditService } from "./audit.service.js"

/**
 * Owns `audit_events` (scope 04, ADR-009). Imports nothing and has no
 * routes: every module whose change is an audit event imports this one and
 * calls `AuditService.record(tx, …)` inside that change's transaction —
 * `workspaces` (`member.*`) and `projects` (`project.*`). The route that
 * reads the log is `AuditLogModule`'s, which may depend on `WorkspacesModule`
 * where this one may not: `WorkspacesModule` imports this one.
 */
@Module({
  providers: [AuditRepository, AuditService],
  exports: [AuditService],
})
export class AuditModule {}
