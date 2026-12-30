import { Module } from "@nestjs/common"

import { IdempotencyModule } from "../../common/idempotency/idempotency.module.js"
import { AuditModule } from "../audit/audit.module.js"
import { PreferencesWriterModule } from "../auth/preferences-writer.module.js"
import { MailModule } from "../mail/mail.module.js"
import { InvitationsController } from "./invitations.controller.js"
import { WorkspacesController } from "./workspaces.controller.js"
import { WorkspacesRepository } from "./workspaces.repository.js"
import { WorkspacesService } from "./workspaces.service.js"

/**
 * Owns `workspaces`, `members` and `invitations` (scope 02), and serves
 * the public invitation routes, `GET /invitations/:token` and its `/accept`,
 * from `InvitationsController`.
 *
 * `WorkspacesService` is exported because the access guard resolves
 * membership through it on every workspace-scoped route, and because every
 * other feature module asks it for permission rather than re-deriving the
 * rules.
 */
@Module({
  // `PreferencesWriterModule`, not `AuthModule`: accepting an invitation
  // sets `last_workspace_id`, and `AuthModule` imports this one, so importing
  // it back would be a cycle. A module that seeds rows into a new Workspace
  // follows the same rule: give it a small seeder module this one imports.
  // `AuditModule` for the `member.*` events, written in the transaction of
  // each change. `IdempotencyModule` for the invite's `@Idempotent()`.
  imports: [
    MailModule,
    PreferencesWriterModule,
    AuditModule,
    IdempotencyModule,
  ],
  controllers: [WorkspacesController, InvitationsController],
  providers: [WorkspacesRepository, WorkspacesService],
  exports: [WorkspacesService],
})
export class WorkspacesModule {}
