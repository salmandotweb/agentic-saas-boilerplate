import { newUuid } from "@acme/shared/types/ids"
import { issueServiceToken, serviceTokenWorkspace } from "./service-token.js"
import { hashSecret } from "./session-token.js"

describe("service token secrets", () => {
  it("uses a random secret and authenticates the full workspace-bound credential", () => {
    const workspaceId = newUuid()
    const first = issueServiceToken(workspaceId)
    const second = issueServiceToken(workspaceId)
    expect(first.secret).toMatch(/^acme_tok_ws_/)
    expect(first.secret).not.toBe(second.secret)
    expect(first.hash).toBe(hashSecret(first.secret))
    expect(first.hash).not.toContain(first.secret)
    expect(serviceTokenWorkspace(first.secret)).toBe(workspaceId)
  })
  it.each(["", "acme_tok_bad", "Bearer secret", "acme_tok_ws_invalid.secret"])(
    "refuses malformed credentials: %s",
    (secret) => {
      expect(serviceTokenWorkspace(secret)).toBeNull()
    }
  )
})
