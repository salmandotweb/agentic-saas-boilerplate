import { Module } from "@nestjs/common"

import { IdempotencyModule } from "../../common/idempotency/idempotency.module.js"
import { AuditModule } from "../audit/audit.module.js"
import { WorkspacesModule } from "../workspaces/workspaces.module.js"
import { ProjectsController } from "./projects.controller.js"
import { ProjectsRepository } from "./projects.repository.js"
import { ProjectsService } from "./projects.service.js"

/**
 * Owns `projects` (scope 03), the template's example resource.
 *
 * `ProjectsService` is exported so a module whose rows hang off a Project
 * can call `require()` or `requireWritable()` to prove the Project is inside
 * the caller's Workspace before it does anything else.
 */
@Module({
  imports: [WorkspacesModule, AuditModule, IdempotencyModule],
  controllers: [ProjectsController],
  providers: [ProjectsRepository, ProjectsService],
  exports: [ProjectsService],
})
export class ProjectsModule {}
