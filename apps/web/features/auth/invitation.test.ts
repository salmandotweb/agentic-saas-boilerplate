import { describe, expect, it } from "vitest"

import { mayBeInvitedAddress } from "./invitation"

describe("mayBeInvitedAddress", () => {
  it("matches the first character and the domain, whatever the case", () => {
    expect(mayBeInvitedAddress("ada@example.com", "a•••@example.com")).toBe(
      true
    )
    expect(mayBeInvitedAddress(" Ada@Example.COM ", "a•••@example.com")).toBe(
      true
    )
  })

  it("rules out another domain or another first character", () => {
    expect(mayBeInvitedAddress("ada@other.com", "a•••@example.com")).toBe(false)
    expect(mayBeInvitedAddress("bo@example.com", "a•••@example.com")).toBe(
      false
    )
  })

  it("cannot tell two addresses the mask shares apart, and leaves that to the API", () => {
    expect(mayBeInvitedAddress("amos@example.com", "a•••@example.com")).toBe(
      true
    )
  })

  it("rules nothing in without a domain on either side", () => {
    expect(mayBeInvitedAddress("ada", "a•••@example.com")).toBe(false)
    expect(mayBeInvitedAddress("ada@example.com", "a•••")).toBe(false)
  })
})
