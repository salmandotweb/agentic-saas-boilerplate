import { Module } from "@nestjs/common"

import { CoreModule } from "../core.module.js"
import { AuditModule } from "../modules/audit/audit.module.js"
import { ProjectsModule } from "../modules/projects/projects.module.js"

import { DemoSeedRepository } from "./demo-seed.repository.js"
import { DemoSeedService } from "./demo-seed.service.js"

/** An explicit CLI only (`pnpm db:seed`); neither entrypoint imports it. */
@Module({
  imports: [CoreModule, AuditModule, ProjectsModule],
  providers: [DemoSeedRepository, DemoSeedService],
  exports: [DemoSeedService],
})
export class DemoSeedModule {}
