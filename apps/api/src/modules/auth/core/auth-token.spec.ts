import { AUTH_TOKEN_KIND } from "../../../database/schema/enums.js"
import { authConfig } from "../auth.config.js"
import {
  authTokenExpiry,
  EMAILED_TOKEN_KINDS,
  issueAuthToken,
} from "./auth-token.js"
import { hashSecret } from "./session-token.js"

const NOW = new Date("2026-09-23T12:00:00.000Z")

describe("authTokenExpiry", () => {
  it("gives a verification link a day and a reset link an hour", () => {
    expect(authTokenExpiry("verify_email", NOW).toISOString()).toBe(
      "2026-09-24T12:00:00.000Z"
    )
    expect(authTokenExpiry("password_reset", NOW).toISOString()).toBe(
      "2026-09-23T13:00:00.000Z"
    )
  })
})

describe("issueAuthToken", () => {
  it("stores only the SHA-256 of the secret it hands out", () => {
    const token = issueAuthToken("password_reset", NOW)
    expect(token.hash).toBe(hashSecret(token.secret))
    expect(token.hash).not.toContain(token.secret)
  })

  it("carries tokenBytes of entropy, base64url encoded", () => {
    const token = issueAuthToken("verify_email", NOW)
    expect(token.secret).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(Buffer.from(token.secret, "base64url")).toHaveLength(
      authConfig.tokenBytes
    )
  })

  it("never issues the same secret twice", () => {
    const secrets = new Set(
      Array.from(
        { length: 50 },
        () => issueAuthToken("verify_email", NOW).secret
      )
    )
    expect(secrets.size).toBe(50)
  })
})

describe("EMAILED_TOKEN_KINDS", () => {
  it("issues verification and reset, and not the Later magic link", () => {
    expect([...EMAILED_TOKEN_KINDS].sort()).toEqual([
      "password_reset",
      "verify_email",
    ])
    for (const kind of EMAILED_TOKEN_KINDS) {
      expect(AUTH_TOKEN_KIND).toContain(kind)
    }
  })
})
