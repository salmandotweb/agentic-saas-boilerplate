import { authConfig } from "../auth.config.js"
import { checkPassword, PASSWORD_PROBLEM_MESSAGE } from "./password.js"

describe("checkPassword", () => {
  it("accepts a reasonable password", () => {
    expect(checkPassword("correct horse battery staple")).toBeNull()
  })

  it("rejects anything under the minimum length", () => {
    const short = "a".repeat(authConfig.password.minLength - 1)
    expect(checkPassword(short)).toBe("too_short")
  })

  it("accepts exactly the minimum length", () => {
    const exact = "a1b2c3d4e5f6g7h8".slice(0, authConfig.password.minLength)
    expect(checkPassword(exact)).toBeNull()
  })

  it("rejects anything over the maximum length", () => {
    const long = "a".repeat(authConfig.password.maxLength + 1)
    expect(checkPassword(long)).toBe("too_long")
  })

  it("rejects the passwords that show up in every breach corpus, whatever their case", () => {
    expect(checkPassword("password")).toBe("too_common")
    expect(checkPassword("ChangeMe")).toBe("too_common")
  })

  it("rejects a password built from the email local part", () => {
    expect(checkPassword("amelia-was-here", "amelia@acme.dev")).toBe(
      "contains_email"
    )
  })

  it("ignores a local part too short to be meaningful", () => {
    expect(checkPassword("a-long-enough-one", "ab@acme.dev")).toBeNull()
  })

  it("has a message for every problem it can report", () => {
    const problems = [
      checkPassword("short"),
      checkPassword("a".repeat(authConfig.password.maxLength + 1)),
      checkPassword("password"),
      checkPassword("amelia-was-here", "amelia@acme.dev"),
    ]
    for (const problem of problems) {
      expect(problem).not.toBeNull()
      expect(PASSWORD_PROBLEM_MESSAGE[problem!]).toBeTruthy()
    }
  })
})
