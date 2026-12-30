import { loginSchema } from "@acme/shared/schemas"
import { describe, expect, it } from "vitest"

import { ApiError } from "@/lib/api"

import {
  schemaErrors,
  SIGN_IN_REFUSED,
  signInFailure,
  signUpFailure,
  signUpFieldErrors,
} from "./form-errors"

describe("schemaErrors", () => {
  it("returns the first message per field, or null for a valid form", () => {
    expect(schemaErrors(loginSchema, { email: "nope", password: "" })).toEqual({
      email: "Enter a valid email address.",
      password: "Enter a password.",
    })
    expect(
      schemaErrors(loginSchema, { email: "ada@example.com", password: "x" })
    ).toBeNull()
  })
})

describe("signInFailure", () => {
  it("gives a wrong password and a missing account the same sentence", () => {
    const wrongPassword = new ApiError(
      401,
      "unauthenticated",
      "Email or password is incorrect."
    )
    const missingAccount = new ApiError(
      401,
      "unauthenticated",
      "Some other wording the API might use."
    )

    expect(signInFailure(wrongPassword)).toBe(SIGN_IN_REFUSED)
    expect(signInFailure(missingAccount)).toBe(SIGN_IN_REFUSED)
  })

  it("leaves a field refusal to its field", () => {
    const invalid = new ApiError(
      422,
      "validation_failed",
      "1 field is invalid.",
      null,
      [{ path: "email", message: "Enter a valid email address." }]
    )
    expect(signInFailure(invalid)).toBeNull()
  })

  it("says how long to wait when the API is slowing sign-ins down", () => {
    const limited = new ApiError(
      429,
      "rate_limited",
      "Slow down.",
      null,
      [],
      60
    )
    expect(signInFailure(limited)).toBe(
      "Too many attempts. Try again in 60 seconds."
    )
  })

  it("says the lockout's wait in minutes", () => {
    const locked = new ApiError(
      429,
      "rate_limited",
      "Too many failed sign-ins for this address. Try again in 12 minutes.",
      null,
      [],
      700
    )
    expect(signInFailure(locked)).toBe(
      "Too many attempts. Try again in 12 minutes."
    )
  })

  it("names an unreachable API rather than blaming the password", () => {
    expect(signInFailure(new TypeError("fetch failed"))).toBe(
      "We could not reach Acme. Check your connection and try again."
    )
    expect(signInFailure(null)).toBeNull()
  })
})

describe("sign-up refusals", () => {
  it("puts the weak password under the password field", () => {
    const weak = new ApiError(
      422,
      "validation_failed",
      "Use at least 8 characters.",
      null,
      [{ path: "password", message: "Use at least 8 characters." }]
    )
    expect(signUpFieldErrors(weak)).toEqual({
      password: "Use at least 8 characters.",
    })
    expect(signUpFailure(weak)).toBeNull()
  })

  it("puts an address already in use under the email field", () => {
    const taken = new ApiError(
      409,
      "conflict",
      "An account already uses that email address."
    )
    expect(signUpFieldErrors(taken)).toEqual({
      email: "An account already uses that email address.",
    })
    expect(signUpFailure(taken)).toBeNull()
  })

  it("puts anything else above the form", () => {
    const down = new ApiError(
      500,
      "internal",
      "Something went wrong on our side."
    )
    expect(signUpFailure(down)).toBe("Something went wrong on our side.")
    expect(signUpFieldErrors(down)).toEqual({})
  })
})
