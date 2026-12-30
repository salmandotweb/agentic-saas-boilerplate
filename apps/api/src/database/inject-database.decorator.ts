import { Inject } from "@nestjs/common"

/** The Drizzle instance provided by `DatabaseModule`. */
export const DATABASE = Symbol("DATABASE")

/** The `pg` pool underneath it, for the rare code that needs a raw client. */
export const PG_POOL = Symbol("PG_POOL")

/**
 * Resolves once PostgreSQL has answered and the login is the runtime role.
 * It carries no handle: a provider that only has to be built after the
 * database is reachable — BullMQ's queues — injects this, not the pool.
 */
export const DATABASE_READY = Symbol("DATABASE_READY")

/** `@InjectDatabase() private readonly db: Database` */
export const InjectDatabase = () => Inject(DATABASE)

/** `@InjectPool() private readonly pool: Pool` */
export const InjectPool = () => Inject(PG_POOL)
