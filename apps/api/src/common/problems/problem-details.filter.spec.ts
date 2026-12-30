import { type ArgumentsHost, Logger } from "@nestjs/common"
import type { Request, Response } from "express"

import {
  PG_FOREIGN_KEY_VIOLATION,
  PG_RESTRICT_VIOLATION,
  PG_UNIQUE_VIOLATION,
} from "../../database/pg-errors.js"
import { ProblemDetailsFilter } from "./problem-details.filter.js"
import { Problems } from "./problem.exception.js"

/** What Drizzle throws: its own error, with the driver's as `cause`. */
function failedQuery(code: string, message: string): Error {
  const driver = Object.assign(new Error(message), { code })
  return new Error("Failed query: delete from ...", { cause: driver })
}

function render(exception: unknown) {
  const response = {
    status: vi.fn(),
    setHeader: vi.fn(),
    json: vi.fn(),
  }
  const request = { method: "DELETE", originalUrl: "/api/v1/x", headers: {} }
  const host = {
    switchToHttp: () => ({
      getRequest: () => request as unknown as Request,
      getResponse: () => response as unknown as Response,
    }),
  } as unknown as ArgumentsHost
  new ProblemDetailsFilter().catch(exception, host)
  return response.json.mock.calls[0]![0] as Record<string, unknown>
}

describe("ProblemDetailsFilter — PostgreSQL errors", () => {
  // A 500 logs its stack; that is the filter working, not test output.
  beforeAll(() => {
    vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined)
  })

  it("answers the audit log trigger's refusal as 409 conflict, not 500", () => {
    const body = render(
      failedQuery(
        PG_RESTRICT_VIOLATION,
        "audit_events is append-only (attempted DELETE)"
      )
    )
    expect(body).toMatchObject({ status: 409, code: "conflict" })
  })

  it("answers a unique or foreign-key violation as 409 conflict", () => {
    for (const code of [PG_UNIQUE_VIOLATION, PG_FOREIGN_KEY_VIOLATION]) {
      expect(render(failedQuery(code, "violates"))).toMatchObject({
        status: 409,
        code: "conflict",
      })
    }
  })

  it("keeps an unrecognised database error a 500", () => {
    expect(render(failedQuery("P0001", "raised"))).toMatchObject({
      status: 500,
      code: "internal",
    })
  })
})

describe("ProblemDetailsFilter — plan limits", () => {
  it("writes the limit, the count and the upgrade path into the body", () => {
    const body = render(
      Problems.planLimit({ key: "seats", value: 3 }, 3, "pro", "Full.")
    )
    expect(body).toMatchObject({
      type: "urn:acme:problem:plan_limit_reached",
      status: 403,
      code: "plan_limit_reached",
      detail: "Full.",
      limit: { key: "seats", value: 3 },
      current: 3,
      upgrade_path: "pro",
    })
    expect(body).not.toHaveProperty("errors")
  })

  it("adds no extension member to any other problem", () => {
    const body = render(Problems.forbidden())
    expect(Object.keys(body).sort()).toEqual([
      "code",
      "detail",
      "request_id",
      "status",
      "title",
      "type",
    ])
  })
})

describe("Problems.rateLimited", () => {
  it("carries Retry-After in seconds, and the wait in seconds by default", () => {
    const problem = Problems.rateLimited(42)
    expect(problem.getStatus()).toBe(429)
    expect(problem.headers).toEqual({ "Retry-After": "42" })
    expect(problem.detail).toBe("Try again in 42 seconds.")
  })

  it("keeps a caller's own sentence whole, as the sign-in lockout words it", () => {
    const problem = Problems.rateLimited(90, "Try again in 2 minutes.")
    expect(problem.headers).toEqual({ "Retry-After": "90" })
    expect(problem.detail).toBe("Try again in 2 minutes.")
  })
})
