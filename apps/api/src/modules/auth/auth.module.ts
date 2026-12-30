import { Module } from "@nestjs/common"
import { OutboundHttpModule } from "../../common/http/outbound-http.module.js"

import { MailModule } from "../mail/mail.module.js"
import { WorkspacesModule } from "../workspaces/workspaces.module.js"
import { AuthController } from "./auth.controller.js"
import { AuthRepository } from "./auth.repository.js"
import { AuthService } from "./auth.service.js"
import { OAuthController } from "./oauth.controller.js"
import { SessionsController } from "./sessions.controller.js"
import { OAuthService } from "./oauth.service.js"
import { IdentitiesController } from "./identities.controller.js"
import { ServiceTokensController } from "./service-tokens.controller.js"
import { ServiceTokensService } from "./service-tokens.service.js"
import { ServiceTokensRepository } from "./service-tokens.repository.js"

/**
 * Owns `users`, `sessions`, `user_identities`, `auth_tokens` and
 * `login_attempts` (scope 01), and writes `user_preferences` until a `users`
 * module exists (registry).
 *
 * `AuthService` is exported because the access guard calls `authenticate()`
 * on every request; nothing else outside this module touches the repository,
 * but the worker's scheduled prune of expired rows, which provides
 * `AuthRepository` for itself (`maintenance-worker.module.ts`).
 * It imports `WorkspacesModule` because sign-up creates the User's home
 *, `GET /auth/me` lists their Workspaces, and deleting the
 * account leaves every one of them.
 */
@Module({
  imports: [MailModule, WorkspacesModule, OutboundHttpModule],
  controllers: [
    AuthController,
    SessionsController,
    OAuthController,
    IdentitiesController,
    ServiceTokensController,
  ],
  providers: [
    AuthRepository,
    AuthService,
    OAuthService,
    ServiceTokensService,
    ServiceTokensRepository,
  ],
  exports: [AuthService, ServiceTokensService],
})
export class AuthModule {}
