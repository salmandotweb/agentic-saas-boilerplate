import { describe, expect, it } from "vitest"

import { PLAN_LIMITS } from "../constants/plans.js"
import {
  COUNTED_LIMITS,
  PROBLEM_CODES,
  PROBLEM_TYPE_BASE,
  isPlanLimitProblem,
  isProblemCode,
  isProblemDetails,
  problemStatus,
  problemType,
} from "./problem.js"

describe("PROBLEM_CODES", () => {
  // The API re-exports this map instead of declaring one of its own, so a
  // code the API raises has to be spelled here or the web cannot branch on
  // it. Restated in full: renaming or dropping a code breaks every client
  // that branches on it, so it cannot happen by accident.
  it("is the whole catalogue a client branches on, each code with its status", () => {
    expect(PROBLEM_CODES).toStrictEqual({
      unauthenticated: 401,
      forbidden: 403,
      email_unverified: 403,
      feature_not_available: 403,
      plan_limit_reached: 403,
      not_found: 404,
      conflict: 409,
      idempotency_mismatch: 409,
      invalid_state_transition: 409,
      provider_unavailable: 409,
      precondition_failed: 412,
      payload_too_large: 413,
      validation_failed: 422,
      rate_limited: 429,
      upstream_unavailable: 503,
      internal: 500,
    })
  })

  it("names an unverified email apart from a role's refusal at the same status", () => {
    // Confirming the address lifts the one and not the other, and the status
    // cannot tell them apart: only the code can.
    expect(PROBLEM_CODES.email_unverified).toBe(PROBLEM_CODES.forbidden)
  })

  it("gives every code a status a client can act on", () => {
    for (const status of Object.values(PROBLEM_CODES)) {
      expect(status).toBeGreaterThanOrEqual(400)
      expect(status).toBeLessThan(600)
    }
  })
})

describe("problem helpers", () => {
  it("builds a URN type that needs no deployment domain", () => {
    expect(PROBLEM_TYPE_BASE).toMatch(/^urn:[a-z][a-z0-9-]*:problem:$/)
    expect(problemType("plan_limit_reached")).toBe(
      `${PROBLEM_TYPE_BASE}plan_limit_reached`
    )
  })

  it("reads a status back out of a code", () => {
    expect(problemStatus("conflict")).toBe(409)
    expect(problemStatus("validation_failed")).toBe(422)
  })

  it("narrows an unknown value to a code", () => {
    expect(isProblemCode("invalid_state_transition")).toBe(true)
    expect(isProblemCode("teapot")).toBe(false)
    expect(isProblemCode(409)).toBe(false)
  })

  it("narrows a fetch result to a problem document", () => {
    expect(
      isProblemDetails({
        type: `${PROBLEM_TYPE_BASE}not_found`,
        code: "not_found",
        status: 404,
      })
    ).toBe(true)
    expect(isProblemDetails({ message: "nope" })).toBe(false)
    expect(isProblemDetails(null)).toBe(false)
  })
})

describe("COUNTED_LIMITS", () => {
  // Past one of these a write is refused as `plan_limit_reached`, and the
  // body names it by its `PlanLimits` key, as the session envelope does.
  it("names the limits a write can be refused at, each a PlanLimits key", () => {
    expect([...COUNTED_LIMITS]).toEqual([
      "seats",
      "projects",
      "generationsPerMonth",
      "chatMessagesPerMonth",
    ])
    for (const key of COUNTED_LIMITS) {
      expect(Object.keys(PLAN_LIMITS.free)).toContain(key)
    }
  })
})

describe("isPlanLimitProblem", () => {
  const body = {
    type: `${PROBLEM_TYPE_BASE}plan_limit_reached`,
    title: "Plan limit reached",
    status: 403,
    detail: "Your Free plan includes 3 projects.",
    code: "plan_limit_reached",
    request_id: "req_1",
    limit: { key: "projects", value: 3 },
    current: 3,
    upgrade_path: "pro",
  }

  it("narrows a plan_limit_reached body with its limit, count and upgrade path", () => {
    expect(isPlanLimitProblem(body)).toBe(true)
    expect(
      isPlanLimitProblem({ ...body, limit: { key: "seats", value: 3 } })
    ).toBe(true)
    expect(isPlanLimitProblem({ ...body, upgrade_path: null })).toBe(true)
  })

  it("refuses another code, or a body missing a member", () => {
    expect(isPlanLimitProblem({ ...body, code: "forbidden" })).toBe(false)
    expect(isPlanLimitProblem({ ...body, limit: undefined })).toBe(false)
    expect(isPlanLimitProblem({ ...body, limit: null })).toBe(false)
    expect(isPlanLimitProblem({ ...body, current: "3" })).toBe(false)
    expect(
      isPlanLimitProblem({ ...body, limit: { key: "projects", value: "3" } })
    ).toBe(false)
  })

  it("refuses a limit no write is counted against, or a plan that does not exist", () => {
    expect(
      isPlanLimitProblem({ ...body, limit: { key: "storage", value: 1 } })
    ).toBe(false)
    expect(isPlanLimitProblem({ ...body, upgrade_path: "business" })).toBe(
      false
    )
  })
})
