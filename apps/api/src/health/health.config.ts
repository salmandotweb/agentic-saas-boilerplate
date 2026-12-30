import { QUEUES } from "../queue/queue.constants.js"

/** Readiness budgets. Config, not env. */
export const healthConfig = {
  /**
   * The queue the readiness check probes: if its backend answers, BullMQ's
   * schema is migrated and reachable, which is the same answer for every
   * other queue.
   */
  probeQueue: QUEUES.MAIL,
  /**
   * A worker count of zero is reported but does not fail the check. In
   * development the API often runs alone, and a platform that restarts the
   * API because the worker is down turns one outage into two.
   */
  requireWorker: false,
  /**
   * How long each check may take before it counts as down. A backend that
   * accepts the connection and never answers would otherwise hold the probe
   * open — the queue's pool has no connect timeout of its own — and a
   * readiness check must fail, not hang, when its backend is unreachable.
   * Under the platform probe's own timeout, so the `503` and its body are
   * what the platform sees.
   */
  checkTimeoutMs: 3_000,
} as const
