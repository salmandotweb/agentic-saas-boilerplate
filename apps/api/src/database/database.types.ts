import type {
  NodePgDatabase,
  NodePgQueryResultHKT,
} from "drizzle-orm/node-postgres"
import type { PgDatabase } from "drizzle-orm/pg-core"

import type * as schema from "./schema/index.js"

/** The Drizzle handle `DatabaseModule` provides, typed with the whole schema. */
export type Database = NodePgDatabase<typeof schema>

/**
 * Any handle the auth repository and the root-pool exceptions accept: the
 * root pool itself, or a transaction on it — sign-in's, account deletion's,
 * or the one `WorkspacesService.inNewWorkspace` opens for sign-up. A tenant
 * repository takes none, and reads `tenantDb()` (`common/tenant`).
 */
export type Db = PgDatabase<NodePgQueryResultHKT, typeof schema>

/** The transaction `withTenant()` opens, with the `app.*` settings applied. */
export type TenantDb = Parameters<Parameters<Database["transaction"]>[0]>[0]
