import type { Plan } from "./enums.js"

/**
 * Plan gating (architecture 11 § Plans). The API computes `limits` and `features` per
 * Workspace from these tables and ships them in the `GET /auth/me` session
 * envelope; the web never reimplements plan logic, it only reads what it was
 * told. Change a number here and both apps follow.
 */

/** Capabilities a plan can unlock. Order is presentation order. */
export const FEATURES = ["audit_log", "service_tokens"] as const
export type Feature = (typeof FEATURES)[number]

/** Null means unlimited. */
export interface PlanLimits {
  /** Members plus open invitations. */
  seats: number | null
  /** Projects not archived; restoring one counts it again. */
  projects: number | null
  /** AI generations started in the current calendar month, UTC (scope 07). */
  generationsPerMonth: number | null
  /**
   * Chat replies started in the current calendar month, UTC: one for each
   * message sent and each retry (scope 11).
   */
  chatMessagesPerMonth: number | null
}

export const PLAN_LIMITS: Record<Plan, PlanLimits> = {
  free: {
    seats: 3,
    projects: 3,
    generationsPerMonth: 50,
    chatMessagesPerMonth: 100,
  },
  pro: {
    seats: null,
    projects: null,
    generationsPerMonth: 2_000,
    chatMessagesPerMonth: 5_000,
  },
  enterprise: {
    seats: null,
    projects: null,
    generationsPerMonth: null,
    chatMessagesPerMonth: null,
  },
}

export const PLAN_FEATURES: Record<Plan, readonly Feature[]> = {
  free: [],
  pro: ["audit_log", "service_tokens"],
  enterprise: [...FEATURES],
}

/** The plans in upgrade order, cheapest first. */
export const PLAN_ORDER: readonly Plan[] = ["free", "pro", "enterprise"]

/**
 * The plans an owner can buy on their own, through the billing provider's
 * checkout (ADR-011). Free needs no payment and Enterprise is a conversation.
 */
export const SELF_SERVE_PLANS = ["pro"] as const satisfies readonly Plan[]
export type SelfServePlan = (typeof SELF_SERVE_PLANS)[number]

/** True when one more item fits under `limit` given `current` in use. */
export function withinLimit(limit: number | null, current: number): boolean {
  return limit === null || current < limit
}

/** True when `plan` includes `feature`. */
export function hasFeature(plan: Plan, feature: Feature): boolean {
  return PLAN_FEATURES[plan].includes(feature)
}
