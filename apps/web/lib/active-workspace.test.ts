import { describe, expect, it } from "vitest"

import {
  ACME_WORKSPACE_ID,
  ADA_WORKSPACE_ID,
  sessionFixture,
} from "@/features/auth/fixtures"

import { activeWorkspace } from "./active-workspace"

function withLast(last_workspace_id: string | null) {
  return {
    ...sessionFixture,
    preferences: { ...sessionFixture.preferences, last_workspace_id },
  }
}

describe("activeWorkspace", () => {
  it("returns the Workspace the User last chose", () => {
    expect(activeWorkspace(withLast(ACME_WORKSPACE_ID))?.name).toBe("Acme")
  })

  it("lands a new account in the one Workspace sign-up made", () => {
    const signedUp = {
      ...withLast(null),
      workspaces: sessionFixture.workspaces.slice(0, 1),
    }
    expect(activeWorkspace(signedUp)?.id).toBe(ADA_WORKSPACE_ID)
    expect(activeWorkspace(signedUp)?.name).toBe("Ada's workspace")
  })

  it("falls back to the first Workspace once the last one is no longer the User's", () => {
    const stale = withLast("ws_01j9xk3m4np6q7r8s9t0v1w2x9")
    expect(activeWorkspace(stale)?.id).toBe(ADA_WORKSPACE_ID)
  })

  it("is null for a User who belongs to no Workspace", () => {
    expect(activeWorkspace({ ...withLast(null), workspaces: [] })).toBeNull()
  })
})
