import { generateSecret } from "../../auth/core/session-token.js"
import { workspacesConfig } from "../workspaces.config.js"
import {
  invitationExpiry,
  invitationUrl,
  isInvitationToken,
  isSameAddress,
  maskEmail,
} from "./invitation.js"

describe("invitationUrl", () => {
  it("opens the web's /invite/:token landing", () => {
    expect(invitationUrl("http://localhost:3000", "abc_-123")).toBe(
      "http://localhost:3000/invite/abc_-123"
    )
  })

  it("does not double the slash after an origin that ends in one", () => {
    expect(invitationUrl("https://app.acme.dev/", "t0k3n")).toBe(
      "https://app.acme.dev/invite/t0k3n"
    )
  })
})

describe("maskEmail", () => {
  it("keeps the first character and the domain", () => {
    expect(maskEmail("sam@northwind.example")).toBe("s•••@northwind.example")
  })

  it("hides the length of the local part", () => {
    expect(maskEmail("a@example.com")).toBe(maskEmail("ab@example.com"))
  })

  it("survives an address with no local part or no domain", () => {
    expect(maskEmail("@example.com")).toBe("••••@example.com")
    expect(maskEmail("sam")).toBe("s•••")
  })
})

describe("isInvitationToken", () => {
  it("accepts every token the service issues", () => {
    for (let i = 0; i < 20; i += 1) {
      const { secret } = generateSecret(workspacesConfig.invitationSecretBytes)
      expect(isInvitationToken(secret), secret).toBe(true)
    }
  })

  it("refuses what could not have been issued", () => {
    for (const value of [
      "",
      "short",
      "has space in it here",
      "a/b/c/d/e/f/g/h",
    ]) {
      expect(isInvitationToken(value), value).toBe(false)
    }
    expect(isInvitationToken("x".repeat(257))).toBe(false)
  })
})

describe("invitationExpiry", () => {
  it("is invitationTtlDays after the link is issued", () => {
    const now = new Date("2026-09-23T10:00:00.000Z")
    const days = (invitationExpiry(now).getTime() - now.getTime()) / 86_400_000
    expect(days).toBe(workspacesConfig.invitationTtlDays)
  })
})

describe("isSameAddress", () => {
  it("compares case-insensitively", () => {
    expect(
      isSameAddress("Sam@Northwind.Example", "sam@northwind.example")
    ).toBe(true)
    expect(isSameAddress("sam@northwind.example", "sam@other.example")).toBe(
      false
    )
  })
})
