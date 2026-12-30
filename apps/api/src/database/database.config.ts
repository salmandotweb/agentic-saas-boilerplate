/**
 * Database tuning. Config, not env: none of it varies between two
 * deployments of the same code.
 */
export const databaseConfig = {
  /** Connections per process. The worker and the API each get their own pool. */
  poolSize: 10,
  /** Fail a new connection rather than queue behind a saturated pool. */
  connectionTimeoutMs: 5_000,
  /** Return an idle connection to PostgreSQL instead of holding it forever. */
  idleTimeoutMs: 30_000,
  /**
   * How long a starting process waits for PostgreSQL to answer the role
   * check before it exits (`assert-runtime-role.ts`): long enough for a
   * database restart, short enough that a deploy's health check still fails
   * a process that will never connect.
   */
  bootWindowMs: 60_000,
  /** The pause between two tries inside that window. */
  bootRetryDelayMs: 2_000,
  /**
   * `statement_timeout` applied to every workspace transaction
   * (`withTenant`), unless the route class in `common/api.config.ts` picks a
   * different one.
   */
  statementTimeoutMs: 10_000,
  /** Advisory-lock name serialising `migrate.ts` across API and worker rollouts. */
  migrationLockKey: "acme:migrations",
  /**
   * The login the API and the worker run as (`DATABASE_URL`): it owns no
   * table and cannot bypass row-level security (ADR-005). The security
   * migration creates it under this name; `pnpm init:project` renames both.
   */
  runtimeRole: "acme_runtime",
} as const
