/** Fixed-window request limits, shared by every API replica. */
export const rateLimitConfig = {
  auth: { ttl: 60_000, limit: 30 },
  session: { ttl: 60_000, limit: 300 },
  cleanupIntervalMs: 60_000,
  cleanupBatchSize: 1_000,
} as const
