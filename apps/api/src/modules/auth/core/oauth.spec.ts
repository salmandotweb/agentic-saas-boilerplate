import { createHash } from "node:crypto"
import { newOAuthChallenge, safeOAuthNext } from "./oauth.js"

describe("OAuth browser challenge", () => {
  it("binds a fresh S256 challenge to an unpredictable verifier", () => {
    const first = newOAuthChallenge()
    const second = newOAuthChallenge()
    expect(first.verifier).toHaveLength(43)
    expect(first.challenge).toBe(
      createHash("sha256").update(first.verifier).digest("base64url")
    )
    expect(first.state).not.toBe(second.state)
    expect(first.verifier).not.toBe(second.verifier)
  })
  it.each([
    undefined,
    "https://evil.test",
    "//evil.test",
    "/\\evil.test",
    "/\n/evil.test",
  ])("refuses external or ambiguous return paths", (next) =>
    expect(safeOAuthNext(next)).toBeNull()
  )
  it("preserves an internal invitation return path", () =>
    expect(safeOAuthNext("/invite/token?from=mail")).toBe(
      "/invite/token?from=mail"
    ))
})
