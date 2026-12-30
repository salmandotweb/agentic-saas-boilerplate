import { Module } from "@nestjs/common"

import { OutboundHttpModule } from "../../common/http/outbound-http.module.js"
import { AuditModule } from "../audit/audit.module.js"
import { WorkspacesModule } from "../workspaces/workspaces.module.js"
import { StorageClient } from "./storage.client.js"
import { UploadsController } from "./uploads.controller.js"
import { UploadsRepository } from "./uploads.repository.js"
import { UploadsService } from "./uploads.service.js"

/**
 * Owns `uploads` (`docs/modules/uploads.md`; installed by `pnpm add:module
 * uploads`, ADR-013). `OutboundHttpModule` is imported because the module
 * reaches outside the process: to look at an object in the storage bucket
 * and to remove one.
 *
 * `UploadsService` is exported so a module whose rows point at a file can
 * call `require()` to prove it is inside the caller's Workspace before it
 * does anything else.
 */
@Module({
  imports: [WorkspacesModule, AuditModule, OutboundHttpModule],
  controllers: [UploadsController],
  providers: [UploadsRepository, UploadsService, StorageClient],
  exports: [UploadsService],
})
export class UploadsModule {}
