import { Global, Module } from "@nestjs/common"

import { TenantScopes } from "./tenant-scopes.js"

/**
 * `TenantScopes` for every entrypoint. Global, and imported by `CoreModule`,
 * because the worker opens a scope per job as the API opens one per scoped
 * request — and `CommonModule`, where the interceptor lives, is the API's
 * alone.
 */
@Global()
@Module({
  providers: [TenantScopes],
  exports: [TenantScopes],
})
export class TenantModule {}
