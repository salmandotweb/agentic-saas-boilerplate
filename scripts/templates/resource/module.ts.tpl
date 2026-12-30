import { Module } from "@nestjs/common"

import { IdempotencyModule } from "../../common/idempotency/idempotency.module.js"
import { AuditModule } from "../audit/audit.module.js"
import { WorkspacesModule } from "../workspaces/workspaces.module.js"
import { __Pascals__Controller } from "./__kebabs__.controller.js"
import { __Pascals__Repository } from "./__kebabs__.repository.js"
import { __Pascals__Service } from "./__kebabs__.service.js"

/**
 * Owns `__snakes__`.
 *
 * `__Pascals__Service` is exported so a module whose rows hang off one can
 * call `require()` to prove it is inside the caller's Workspace before it
 * does anything else.
 */
@Module({
  imports: [WorkspacesModule, AuditModule, IdempotencyModule],
  controllers: [__Pascals__Controller],
  providers: [__Pascals__Repository, __Pascals__Service],
  exports: [__Pascals__Service],
})
export class __Pascals__Module {}
