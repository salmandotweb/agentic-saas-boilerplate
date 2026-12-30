import { setTimeout as sleep } from "node:timers/promises"

import type { Logger } from "@nestjs/common"
import type { Pool } from "pg"

import { databaseConfig } from "./database.config.js"
import { pgErrorOf } from "./pg-errors.js"

/**
 * PostgreSQL answered, and the login is not the runtime role. Waiting cannot
 * change that, so the boot check never retries it.
 */
export class UnsafeRuntimeRoleError extends Error {
  constructor() {
    super(
      "DATABASE_URL must use the non-owner runtime role without SUPERUSER, BYPASSRLS, CREATEROLE or CREATEDB; use DATABASE_MIGRATION_URL for the owner."
    )
    this.name = "UnsafeRuntimeRoleError"
  }
}

/** RLS cannot protect a connection that owns its tables or bypasses policies. */
export async function assertRuntimeRole(pool: Pool): Promise<void> {
  const { rows } = await pool.query<{
    unsafe: boolean
  }>(`select r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb
      or exists (
        select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r'
          and pg_has_role(current_user, c.relowner, 'MEMBER')
      ) as unsafe
    from pg_roles r where r.rolname = current_user`)
  if (rows[0]?.unsafe !== false) throw new UnsafeRuntimeRoleError()
}

/**
 * What PostgreSQL says while it is starting, stopping or full: `08` is the
 * connection-exception class, `57P01` to `57P03` are an administrator's
 * shutdown, a crash's and "cannot connect now", `53300` is too many
 * connections. Any other SQLSTATE is an answer about this login or this
 * database — a wrong password, a database that does not exist — and the
 * same answer will come back however long the process waits.
 */
const NOT_ACCEPTING = /^(08...|57P0[123]|53300)$/

/**
 * Whether a failed check may be tried again: PostgreSQL never answered — a
 * refused, reset or timed-out connection carries no SQLSTATE — or it
 * answered that it is not taking connections yet.
 */
export function isDatabaseUnreachable(error: unknown): boolean {
  if (error instanceof UnsafeRuntimeRoleError) return false
  const sqlstate = pgErrorOf(error)?.code
  return sqlstate === undefined || NOT_ACCEPTING.test(sqlstate)
}

export interface BootWait {
  /** How long a starting process keeps trying before it gives up. */
  windowMs: number
  /** The pause between two tries. */
  delayMs: number
  now: () => number
  sleep: (ms: number) => Promise<unknown>
}

/**
 * The boot-time role check, with a window for PostgreSQL to come back in.
 *
 * A process that starts while PostgreSQL is restarting would otherwise exit
 * on its first refused connection, and a platform that restarts a crashed
 * process only so many times spends them all in the seconds the database is
 * away. Inside the window the check is tried again; past it the process
 * exits as before.
 *
 * It fails closed. The only way out without an error is the check itself
 * passing on an answer PostgreSQL gave: an unreachable database is never
 * taken for a safe one, and a login that is not the runtime role, a wrong
 * password or a missing database ends the boot at once.
 */
export async function awaitRuntimeRole(
  pool: Pool,
  logger: Pick<Logger, "warn">,
  wait: Partial<BootWait> = {}
): Promise<void> {
  const {
    windowMs,
    delayMs,
    now,
    sleep: pause,
  } = {
    windowMs: databaseConfig.bootWindowMs,
    delayMs: databaseConfig.bootRetryDelayMs,
    now: Date.now,
    sleep,
    ...wait,
  }
  const deadline = now() + windowMs
  for (let attempt = 1; ; attempt++) {
    try {
      return await assertRuntimeRole(pool)
    } catch (error) {
      if (!isDatabaseUnreachable(error) || now() + delayMs > deadline) {
        throw error
      }
      logger.warn(
        {
          attempt,
          sqlstate: pgErrorOf(error)?.code,
          reason: error instanceof Error ? error.message : String(error),
        },
        "PostgreSQL is not answering yet; trying again"
      )
      await pause(delayMs)
    }
  }
}
