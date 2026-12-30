/**
 * Request-handling limits shared by every route. Config, not env: none of it
 * varies between two deployments of the same code.
 *
 * Page sizes are *not* here. `DEFAULT_PAGE_SIZE` / `MAX_PAGE_SIZE` in
 * `@acme/shared/constants/app` are the single declaration, because the
 * web app follows `next_cursor` against the same ceiling the API enforces and
 * two copies of that number drift.
 */
export const apiConfig = {
  /** The JSON body limit of every route, in bytes. */
  bodyLimit: 1024 * 1024,
  /**
   * `statement_timeout` of the workspace transaction per route class, in ms.
   * Picked with `@RouteClass(...)`; `detail` is the default.
   */
  statementTimeouts: {
    list: 5_000,
    detail: 5_000,
    mutation: 10_000,
    /** A Workspace's deletion, which cascades through every row it holds. */
    admin: 60_000,
    public: 3_000,
  },
  /**
   * How long a stored answer to an `Idempotency-Key` is replayed; past it the
   * key is free again (architecture 04 § Idempotency).
   */
  idempotencyKeyTtlHours: 24,
  /** The longest key accepted: visible ASCII, no spaces, 1 to this many. */
  idempotencyKeyMaxLength: 255,
  /**
   * The prune of stored answers past their expiry (`prune-idempotency-keys`,
   * architecture 03 § Idempotency keys): an expired row is never replayed,
   * so deleting it changes no answer.
   */
  idempotencyPrune: {
    /** How often the prune runs. */
    everyMs: 60 * 60_000,
    /** The most rows one transaction deletes. */
    batchSize: 500,
    /**
     * The most transactions one Workspace is given in one run, so a
     * Workspace with a backlog cannot hold the run; the rest goes next time.
     */
    maxBatches: 20,
  },
} as const
