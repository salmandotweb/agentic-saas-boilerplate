import {
  Global,
  Inject,
  Logger,
  Module,
  type OnApplicationShutdown,
} from "@nestjs/common"
import type { Pool } from "pg"

import { databaseProviders } from "./database.providers.js"
import {
  DATABASE,
  DATABASE_READY,
  PG_POOL,
} from "./inject-database.decorator.js"

/**
 * PostgreSQL for every entrypoint. Global, so a feature module never imports
 * it: `@InjectDatabase() private readonly db: Database` is enough.
 *
 * Few classes take the handle: `TenantScopes` (`common/tenant`), which opens
 * every tenant transaction on it, the health probe, and the repositories'
 * root-pool exceptions that architecture 02 § Invariants names — the auth
 * repository and `WorkspacesRepository`'s cross-Workspace reads. Every other
 * repository reads the scope's transaction through `tenantDb()`, so no
 * service has to be told which transaction it is in.
 *
 * The pool's own provider refuses to hand it out to a login stronger than
 * the runtime role (`database.providers.ts`), so nothing here checks again.
 */
@Global()
@Module({
  providers: databaseProviders,
  exports: [DATABASE, DATABASE_READY, PG_POOL],
})
export class DatabaseModule implements OnApplicationShutdown {
  private readonly logger = new Logger(DatabaseModule.name)

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async onApplicationShutdown() {
    await this.pool.end()
    this.logger.log("PostgreSQL pool closed")
  }
}
