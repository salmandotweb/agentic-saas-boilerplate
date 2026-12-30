/**
 * Every queue that exists. Requests return immediately and slow work happens
 * in `apps/api`'s worker entrypoint (`dist/worker.js`), so it survives a
 * deploy. Add a queue here, tune it in the API's `queue.config.ts`, and
 * register a processor for it in `worker.module.ts` — all in one change,
 * because a queue with no processor behind it is a place work goes to die.
 *
 * A queue name is rows in the `bullmq` schema, so this list is the API's
 * spelling of it.
 */
export const QUEUES = {
  /** Transactional mail: verification, password reset, invitations. */
  MAIL: "mail",
  /** AI generations: one provider call each, never on a request (ADR-010). */
  AI: "ai",
  /** The billing provider's webhooks, applied after they are stored (ADR-011). */
  BILLING: "billing",
  /** Chat replies: the model-and-tool loop, streamed through PostgreSQL (ADR-014). */
  CHAT: "chat",
  /**
   * Scheduled clean-ups, each from a Job Scheduler the worker upserts at
   * boot, never from a request (architecture 06 § Scheduled work).
   */
  MAINTENANCE: "maintenance",
} as const

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES]

export const QUEUE_NAMES: readonly QueueName[] = Object.values(QUEUES)

/**
 * Job names within a queue. The API adds jobs by these names — or, on the
 * `maintenance` queue, a Job Scheduler does — and the processor switches on
 * them, so a rename is a wire change, not a refactor.
 */
export const JOBS = {
  SEND_MAIL: "send-mail",
  GENERATE: "generate",
  APPLY_BILLING_EVENT: "apply-billing-event",
  REPLY: "reply",
  /** Settles chat replies whose job is gone (architecture 10 § Chat). */
  SWEEP_STUCK_REPLIES: "sweep-stuck-replies",
  /** Deletes stored `Idempotency-Key` answers past their expiry (architecture 03). */
  PRUNE_IDEMPOTENCY_KEYS: "prune-idempotency-keys",
  /** Deletes expired sessions, auth tokens, OAuth states and old sign-in failures (architecture 03). */
  PRUNE_AUTH_RECORDS: "prune-auth-records",
} as const

export type JobName = (typeof JOBS)[keyof typeof JOBS]
