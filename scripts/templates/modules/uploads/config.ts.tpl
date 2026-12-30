/**
 * Uploads' tuning: the same in every deployment, so constants here and not
 * environment variables (ADR-007). What differs between deployments — the
 * bucket and its credentials — is the five `STORAGE_*` variables
 * (`config/env.ts`). The size and type limits are in
 * `@acme/shared/schemas` (`upload.ts`), where the web reads them too.
 */
export const uploadsConfig = {
  /** How long the signed `PUT` works: long enough for 25 MB on a slow line. */
  putExpiresSeconds: 15 * 60,
  /** How long a download link works: one click, not a link to pass around. */
  getExpiresSeconds: 5 * 60,
  /**
   * How long an upload that was started and never confirmed is held: it
   * counts against the plan's storage, and can be confirmed, for this long.
   * Past the signed `PUT`'s life, so nothing can arrive after it lapses.
   */
  pendingTtlMs: 60 * 60 * 1000,
  /** One call to storage — a look at an object, or its removal. */
  storageTimeoutMs: 10_000,
} as const
