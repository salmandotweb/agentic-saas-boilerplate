import { applyDecorators, UseInterceptors } from "@nestjs/common"
import { ApiHeader } from "@nestjs/swagger"
import { IDEMPOTENCY_KEY_HEADER } from "@acme/shared/constants/app"

import { apiConfig } from "../api.config.js"

import { IdempotencyInterceptor } from "./idempotency.interceptor.js"

/**
 * The route honours `Idempotency-Key` (architecture 04 § Idempotency): a
 * `POST` that creates something or spends money. On the method, beneath the
 * controller's `@UseInterceptors(TenantTransactionInterceptor)`, so it runs
 * inside the request's tenant transaction — `TenantRouteCheck` fails the boot
 * otherwise, on any method but `POST`, and on a route the guard scopes to no
 * Workspace (a session-only path naming `:workspaceId` or an item id), whose
 * key would have no Workspace to belong to. The controller's module imports
 * `IdempotencyModule`.
 */
export function Idempotent(): MethodDecorator {
  return applyDecorators(
    UseInterceptors(IdempotencyInterceptor),
    ApiHeader({
      name: IDEMPOTENCY_KEY_HEADER,
      required: false,
      description: `Makes a retry safe: 1 to ${apiConfig.idempotencyKeyMaxLength} visible characters, new for each action. For ${apiConfig.idempotencyKeyTtlHours} hours the same key with the same request is answered with the first status and body, and nothing runs twice; with a different request, or once this route answers with another status, it is 409 idempotency_mismatch, and while the first is still running 409 conflict with Retry-After: 1.`,
    })
  )
}
