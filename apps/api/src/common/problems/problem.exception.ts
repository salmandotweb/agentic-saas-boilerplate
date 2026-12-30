import { HttpException } from "@nestjs/common"
import type { Plan } from "@acme/shared/constants/enums"
import type { PlanLimitReached } from "@acme/shared/types/problem"

import {
  PROBLEM_CODES,
  type ProblemCode,
  type ProblemError,
  type ProblemExtensions,
} from "./problem-codes.js"

export interface ProblemOptions {
  detail?: string
  errors?: ProblemError[]
  /**
   * RFC 9457 extension members, written into the body beside the standard
   * ones: today only `plan_limit_reached`'s `limit`, `current` and
   * `upgrade_path` (`Problems.planLimit`).
   */
  extensions?: ProblemExtensions
  /** Extra response headers, e.g. `Retry-After`. */
  headers?: Record<string, string>
  cause?: unknown
}

/**
 * One title per `ProblemCode`. `Record<ProblemCode, string>` is deliberate:
 * the catalogue is `@acme/shared/types/problem`, and adding a code there
 * without a title here is a compile error rather than an `undefined` title on
 * the wire.
 */
const TITLES: Record<ProblemCode, string> = {
  unauthenticated: "Authentication required",
  forbidden: "Forbidden",
  email_unverified: "Email not verified",
  feature_not_available: "Feature not available",
  plan_limit_reached: "Plan limit reached",
  not_found: "Not found",
  conflict: "Conflict",
  idempotency_mismatch: "Idempotency key already used",
  invalid_state_transition: "Invalid state transition",
  // An AI or a billing provider this deployment has no keys for.
  provider_unavailable: "Provider unavailable",
  precondition_failed: "Precondition failed",
  payload_too_large: "Payload too large",
  validation_failed: "Validation failed",
  rate_limited: "Too many requests",
  upstream_unavailable: "Service unavailable",
  internal: "Internal error",
}

/**
 * The one exception type controllers and services throw for expected
 * failures. `ProblemDetailsFilter` renders it as `application/problem+json`.
 */
export class ProblemException extends HttpException {
  readonly code: ProblemCode
  readonly title: string
  readonly detail: string
  readonly errors: ProblemError[] | undefined
  readonly extensions: ProblemExtensions | undefined
  readonly headers: Record<string, string>

  constructor(code: ProblemCode, options: ProblemOptions = {}) {
    const status = PROBLEM_CODES[code]
    const title = TITLES[code]
    const detail = options.detail ?? title
    super({ code, title, detail }, status, { cause: options.cause })
    this.name = "ProblemException"
    this.code = code
    this.title = title
    this.detail = detail
    this.errors = options.errors
    this.extensions = options.extensions
    this.headers = options.headers ?? {}
  }
}

/** Short constructors, so call sites read as `throw Problems.notFound()`. */
export const Problems = {
  unauthenticated: (detail?: string) =>
    new ProblemException("unauthenticated", { detail }),
  forbidden: (detail?: string) => new ProblemException("forbidden", { detail }),
  /** The Workspace's plan lacks the feature (`PLAN_FEATURES`, scope 06). */
  featureNotAvailable: (detail?: string) =>
    new ProblemException("feature_not_available", { detail }),
  /**
   * The caller has not confirmed their email, and the action needs a
   * confirmed one: a separate code from `forbidden`, because confirming the
   * address is what lifts it, and a client can say so.
   */
  emailUnverified: (detail = "Confirm your email address to continue.") =>
    new ProblemException("email_unverified", { detail }),
  notFound: (detail?: string) => new ProblemException("not_found", { detail }),
  conflict: (detail?: string) => new ProblemException("conflict", { detail }),
  /**
   * An `Idempotency-Key` whose first request is still running: `409 conflict`
   * with `Retry-After: 1`, after which the retry is answered with what that
   * request stored, or runs itself if it stored nothing (architecture 04 §
   * Idempotency).
   */
  idempotencyInFlight: () =>
    new ProblemException("conflict", {
      detail:
        "A request with this Idempotency-Key is still in progress. Retry in a second.",
      headers: { "Retry-After": "1" },
    }),
  /**
   * The same `Idempotency-Key` came with another request — another body,
   * route or caller: a client minting one key per session rather than one per
   * action. Also a stored answer whose status the route no longer answers
   * with, which `detail` says (architecture 04 § Idempotency).
   */
  idempotencyMismatch: (
    detail = "This Idempotency-Key was already used for a different request. Send a new key for a new action."
  ) => new ProblemException("idempotency_mismatch", { detail }),
  validation: (errors: ProblemError[], detail?: string) =>
    new ProblemException("validation_failed", {
      detail:
        detail ??
        `${errors.length} ${errors.length === 1 ? "field is" : "fields are"} invalid.`,
      errors,
    }),
  /**
   * A countable plan limit is full (scope 06): `limit` names it by its
   * `PlanLimits` key with the plan's value, `current` is the count it was
   * measured against, and `upgradePath` the plan that lifts it, or null when
   * none does. All three go into the body, so a client renders the refusal
   * without re-deriving any plan logic.
   */
  planLimit: (
    limit: PlanLimitReached["limit"],
    current: number,
    upgradePath: Plan | null,
    detail?: string
  ) =>
    new ProblemException("plan_limit_reached", {
      detail:
        detail ??
        `This workspace holds ${current} where its plan allows ${limit.value}.`,
      extensions: { limit, current, upgrade_path: upgradePath },
    }),
  invalidStateTransition: (from: string, to: string) =>
    new ProblemException("invalid_state_transition", {
      detail: `Cannot move from ${from} to ${to}.`,
    }),
  preconditionFailed: (detail?: string) =>
    new ProblemException("precondition_failed", { detail }),
  payloadTooLarge: (detail?: string) =>
    new ProblemException("payload_too_large", { detail }),
  /**
   * `429` with `Retry-After` in seconds. `detail` is the whole sentence when
   * the caller words the wait itself — the sign-in lockout says it in
   * minutes — else the wait in seconds.
   */
  rateLimited: (retryAfterSeconds: number, detail?: string) =>
    new ProblemException("rate_limited", {
      detail: detail ?? `Try again in ${retryAfterSeconds} seconds.`,
      headers: { "Retry-After": String(retryAfterSeconds) },
    }),
  providerUnavailable: (detail?: string, cause?: unknown) =>
    new ProblemException("provider_unavailable", { detail, cause }),
  upstreamUnavailable: (detail?: string, cause?: unknown) =>
    new ProblemException("upstream_unavailable", { detail, cause }),
  internal: (cause?: unknown) => new ProblemException("internal", { cause }),
}
