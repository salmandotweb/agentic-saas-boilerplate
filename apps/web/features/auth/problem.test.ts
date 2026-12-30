import { describe, expect, it } from "vitest"

import { ApiError } from "@/lib/api"

import {
  fieldError,
  formFailure,
  isDeadLink,
  problemDetail,
  problemReference,
} from "./problem"

const weakPassword = new ApiError(
  422,
  "validation_failed",
  "Use at least 8 characters.",
  "req_01",
  [{ path: "password", message: "Use at least 8 characters." }]
)
const mangledToken = new ApiError(
  422,
  "validation_failed",
  "1 field is invalid.",
  null,
  [{ path: "token", message: "This link's token is too long." }]
)
const usedToken = new ApiError(404, "not_found", "This link no longer works.")
const serverDown = new ApiError(503, "upstream_unavailable", "Try again soon.")

describe("the emailed-link problem helpers", () => {
  it("puts a field's message under that field and nowhere else", () => {
    expect(fieldError(weakPassword, "password")).toBe(
      "Use at least 8 characters."
    )
    expect(fieldError(weakPassword, "email")).toBeNull()
    expect(formFailure(weakPassword, ["password"])).toBeNull()
  })

  it("announces what belongs to no field", () => {
    expect(formFailure(serverDown, ["password"])).toBe("Try again soon.")
    expect(formFailure(null, ["password"])).toBeNull()
  })

  it("calls a link dead when its token is unknown, used, expired or unreadable", () => {
    expect(isDeadLink(usedToken)).toBe(true)
    expect(isDeadLink(mangledToken)).toBe(true)
    expect(isDeadLink(weakPassword)).toBe(false)
    expect(isDeadLink(serverDown)).toBe(false)
  })

  it("reads a network failure as one, with no reference", () => {
    const offline = new TypeError("Failed to fetch")
    expect(problemDetail(offline)).toMatch(/could not reach Acme/)
    expect(problemReference(offline)).toBeNull()
    expect(problemReference(weakPassword)).toBe("req_01")
  })
})
