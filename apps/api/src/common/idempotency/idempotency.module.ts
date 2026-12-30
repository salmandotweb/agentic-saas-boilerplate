import { Module } from "@nestjs/common"

import { IdempotencyInterceptor } from "./idempotency.interceptor.js"
import { IdempotencyRepository } from "./idempotency.repository.js"

/**
 * What an `@Idempotent()` route needs (architecture 04 § Idempotency):
 * `IdempotencyInterceptor` and the repository it stores answers with. Nest
 * builds a route's interceptor in the module that declares its controller, so
 * a feature module whose controller carries `@Idempotent()` imports this one —
 * `WorkspacesModule`, for the invite — and a module that forgets fails the
 * boot on the missing `IdempotencyRepository`. Not global: the worker, and a
 * module with no such route, have no use for it.
 */
@Module({
  providers: [IdempotencyInterceptor, IdempotencyRepository],
  exports: [IdempotencyInterceptor, IdempotencyRepository],
})
export class IdempotencyModule {}
