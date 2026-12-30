import { MEMBER_ROLE } from "@acme/shared/constants/enums"
import { describe, expect, it } from "vitest"

import { ROLE_FLOOR, ROLE_SUMMARY, roleAllows, whoMay } from "./roles"

/**
 * The screens offer an action only at or above its floor — the floors the
 * API's `ROLE_PERMISSIONS` enforces (architecture 02); these cases pin the
 * floors the pages read.
 */
describe("roleAllows", () => {
  it("offers the Workspace's deletion, its transfer and billing to the owner alone", () => {
    for (const action of [
      "deleteWorkspace",
      "transferWorkspace",
      "manageBilling",
    ] as const) {
      expect(roleAllows("owner", action)).toBe(true)
      expect(roleAllows("admin", action)).toBe(false)
    }
  })

  it("offers renaming, Members, tokens, the audit log and a Project's danger zone from admin up", () => {
    for (const action of [
      "editWorkspace",
      "manageMembers",
      "manageProjects",
      "readAuditLog",
      "manageServiceTokens",
    ] as const) {
      expect(roleAllows("owner", action)).toBe(true)
      expect(roleAllows("admin", action)).toBe(true)
      expect(roleAllows("member", action)).toBe(false)
      expect(roleAllows("viewer", action)).toBe(false)
    }
  })

  it("lets a member create and edit Projects and use the AI, and a viewer do neither", () => {
    for (const action of [
      "editProjects",
      "generateWithAi",
      "chatWithAi",
    ] as const) {
      expect(roleAllows("member", action)).toBe(true)
      expect(roleAllows("viewer", action)).toBe(false)
    }
  })

  it("keeps every floor a role the API knows, and none at viewer", () => {
    for (const floor of Object.values(ROLE_FLOOR)) {
      expect(MEMBER_ROLE).toContain(floor)
      expect(floor).not.toBe("viewer")
    }
  })
})

describe("whoMay", () => {
  it("names every role that clears the floor, lowest first", () => {
    expect(whoMay("editWorkspace")).toBe("an admin or the owner")
    expect(whoMay("manageMembers")).toBe("an admin or the owner")
    expect(whoMay("editProjects")).toBe("a member, an admin or the owner")
  })

  it("names the owner alone for what only the owner may do", () => {
    expect(whoMay("deleteWorkspace")).toBe("the owner")
    expect(whoMay("transferWorkspace")).toBe("the owner")
    expect(whoMay("manageBilling")).toBe("the owner")
  })

  it("starts a sentence when asked to", () => {
    expect(whoMay("manageMembers", { sentenceStart: true })).toBe(
      "An admin or the owner"
    )
  })
})

describe("ROLE_SUMMARY", () => {
  it("gives every role one short sentence of plain words", () => {
    for (const summary of Object.values(ROLE_SUMMARY)) {
      // Two lines at most of the role picker's list (w-80, text-xs, about 45
      // characters a line) and of the auth card at 390px (about 46).
      expect(summary.length).toBeLessThanOrEqual(70)
      expect(summary).toMatch(/^[A-Z][^.]+\.$/)
    }
  })

  it("says each role above member includes the one below, so a line read alone does not shrink it", () => {
    expect(ROLE_SUMMARY.viewer).toMatch(/^Can /)
    expect(ROLE_SUMMARY.member).toMatch(/^Can /)
    expect(ROLE_SUMMARY.admin).toMatch(/^Everything a member can, plus /)
    expect(ROLE_SUMMARY.owner).toMatch(/^Everything an admin can, plus /)
  })
})
