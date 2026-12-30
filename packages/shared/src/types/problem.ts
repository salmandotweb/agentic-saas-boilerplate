import { PLAN, type Plan } from "../constants/enums.js"
import type { PlanLimits } from "../constants/plans.js"

/**
 * Error catalogue shared by the API (which raises them) and the web app
 * (which switches on `code`). Every non-2xx response is RFC 9457
 * `application/problem+json` with these fields.
 *
 * This map is the single declaration: `apps/api`'s
 * `common/problems/problem-codes.ts` re-exports it rather than keeping a
 * second list, so a code cannot exist on one side of the wire only. The
 * `code` is the stable part of the contract — clients branch on it, never on
 * the status or on `detail` — and a new failure mode means a new entry here
 * rather than a new shape of body.
 */
export const PROBLEM_CODES = {
  unauthenticated: 401,
  forbidden: 403,
  /**
   * The caller's email is unconfirmed and the action needs a confirmed one.
   * Confirming it lifts the refusal, which is why it is not `forbidden`.
   */
  email_unverified: 403,
  feature_not_available: 403,
  plan_limit_reached: 403,
  not_found: 404,
  conflict: 409,
  idempotency_mismatch: 409,
  /** A resource has left the state the request assumed. */
  invalid_state_transition: 409,
  /** The AI provider a generation needs is not configured on this deployment. */
  provider_unavailable: 409,
  precondition_failed: 412,
  payload_too_large: 413,
  validation_failed: 422,
  rate_limited: 429,
  /** A third party failed us — the database, a model provider, the billing API. */
  upstream_unavailable: 503,
  internal: 500,
} as const satisfies Record<string, number>

export type ProblemCode = keyof typeof PROBLEM_CODES

/**
 * Stable identifiers that do not depend on a registered deployment domain.
 * A problem body's `type` is `urn:acme:problem:<code>`.
 */
export const PROBLEM_TYPE_BASE = "urn:acme:problem:"

/** One field-level failure inside a `validation_failed` problem. */
export interface ProblemError {
  /** Dotted path into the request body (`members.2.email`). */
  path?: string
  message: string
  code?: string
}

export interface ProblemDetails {
  /** `urn:acme:problem:<code>`. */
  type: string
  title: string
  status: number
  detail: string
  /**
   * A `ProblemCode`. Typed as `string` so an older web app can still read a
   * problem document from a newer API instead of failing to parse it.
   */
  code: string
  request_id: string
  errors?: ProblemError[]
}

/**
 * The `PlanLimits` keys a `plan_limit_reached` body can name: the limits a
 * write is refused at. Declared here, beside the body that carries it, so the
 * problem catalogue loads no plan values.
 */
export const COUNTED_LIMITS = [
  "seats",
  "projects",
  "generationsPerMonth",
  "chatMessagesPerMonth",
] as const satisfies readonly (keyof PlanLimits)[]
export type CountedLimit = (typeof COUNTED_LIMITS)[number]

/**
 * The members a `plan_limit_reached` body adds to the problem (scope 06), so a client renders the limit, how much of it is used and the
 * plan that lifts it without re-deriving any plan logic.
 */
export interface PlanLimitReached {
  /**
   * Which limit, by its `PlanLimits` key verbatim (as the session envelope's
   * `limits` carries it), and its value on the Workspace's plan.
   */
  limit: { key: CountedLimit; value: number }
  /**
   * The count the limit was measured against: how many the Workspace holds,
   * the refused one not counted.
   */
  current: number
  /** The first plan above the Workspace's that admits it; null when none does. */
  upgrade_path: Plan | null
}

/** A `plan_limit_reached` problem document. */
export type PlanLimitProblem = ProblemDetails & PlanLimitReached

export function isProblemCode(value: unknown): value is ProblemCode {
  // `in` would also find `toString` and the rest of Object's prototype.
  return typeof value === "string" && Object.hasOwn(PROBLEM_CODES, value)
}

export function problemType(code: ProblemCode): string {
  return `${PROBLEM_TYPE_BASE}${code}`
}

export function problemStatus(code: ProblemCode): number {
  return PROBLEM_CODES[code]
}

/** Narrows an unknown fetch result to a problem document. */
export function isProblemDetails(value: unknown): value is ProblemDetails {
  if (typeof value !== "object" || value === null) return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.type === "string" &&
    typeof candidate.code === "string" &&
    typeof candidate.status === "number"
  )
}

/**
 * Narrows a problem document to a `plan_limit_reached` one carrying its
 * limit, count and upgrade path.
 */
export function isPlanLimitProblem(value: unknown): value is PlanLimitProblem {
  if (!isProblemDetails(value) || value.code !== "plan_limit_reached") {
    return false
  }
  const candidate = value as unknown as Record<string, unknown>
  const limit = candidate.limit as Record<string, unknown> | null | undefined
  return (
    typeof limit === "object" &&
    limit !== null &&
    typeof limit.key === "string" &&
    (COUNTED_LIMITS as readonly string[]).includes(limit.key) &&
    typeof limit.value === "number" &&
    typeof candidate.current === "number" &&
    (candidate.upgrade_path === null ||
      (typeof candidate.upgrade_path === "string" &&
        (PLAN as readonly string[]).includes(candidate.upgrade_path)))
  )
}
