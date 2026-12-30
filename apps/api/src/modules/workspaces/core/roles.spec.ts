import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

import { MEMBER_ROLE, type MemberRole } from "../../../database/schema/enums.js"
import {
  atLeast,
  can,
  canAssignRole,
  DEFAULT_INVITE_ROLE,
  FOUNDING_ROLE,
  type Permission,
  ROLE_PERMISSIONS,
  roleRefusal,
} from "./roles.js"

/** Least to most powerful: each role holds everything the one below does. */
const LADDER = [
  "viewer",
  "member",
  "admin",
  "owner",
] as const satisfies readonly MemberRole[]

describe("ROLE_PERMISSIONS", () => {
  it("covers every member role", () => {
    for (const role of MEMBER_ROLE) {
      expect(ROLE_PERMISSIONS[role], role).toBeDefined()
    }
  })

  it("is strictly cumulative up the ladder", () => {
    for (let i = 1; i < LADDER.length; i += 1) {
      const lower = ROLE_PERMISSIONS[LADDER[i - 1]!]
      const higher = ROLE_PERMISSIONS[LADDER[i]!]
      for (const permission of lower) {
        expect(higher, `${LADDER[i]} keeps ${permission}`).toContain(permission)
      }
      expect(higher.length).toBeGreaterThan(lower.length)
    }
  })

  it("lets only the owner delete the workspace", () => {
    for (const role of MEMBER_ROLE) {
      expect(can(role, "workspace:delete"), role).toBe(role === "owner")
    }
  })

  it("lets only the owner transfer the workspace", () => {
    for (const role of MEMBER_ROLE) {
      expect(can(role, "workspace:transfer"), role).toBe(role === "owner")
    }
  })

  it("lets only the owner manage the workspace's billing", () => {
    for (const role of MEMBER_ROLE) {
      expect(can(role, "workspace:billing"), role).toBe(role === "owner")
    }
  })

  // architecture 02: a member creates and edits a Project, and only an admin
  // archives, restores or deletes one.
  it("keeps archiving, restoring and deleting a Project at admin", () => {
    for (const role of MEMBER_ROLE) {
      expect(can(role, "project:manage"), role).toBe(atLeast(role, "admin"))
    }
    expect(can("member", "project:write")).toBe(true)
  })

  // scope 07: asking for an AI generation is work, at `member`, like writing
  // a Project; a viewer reads the generations and asks for none.
  it("lets a member and above ask for an AI generation, never a viewer", () => {
    for (const role of MEMBER_ROLE) {
      expect(can(role, "ai:generate"), role).toBe(atLeast(role, "member"))
    }
  })

  // scope 11: every Member reads the Workspace's conversations; sending a
  // message spends the plan's allowance, so it sits with the work, at member.
  it("lets every member read a conversation and a member and above write one", () => {
    for (const role of MEMBER_ROLE) {
      expect(can(role, "conversation:read"), role).toBe(true)
      expect(can(role, "conversation:write"), role).toBe(
        atLeast(role, "member")
      )
    }
  })

  it("keeps people, settings, the audit log and service tokens at admin", () => {
    const administration: Permission[] = [
      "workspace:update",
      "member:invite",
      "member:remove",
      "member:set_role",
      "audit:read",
      "service_token:manage",
    ]
    for (const role of MEMBER_ROLE) {
      for (const permission of administration) {
        expect(can(role, permission), `${role} ${permission}`).toBe(
          atLeast(role, "admin")
        )
      }
    }
  })

  it("never lets a viewer write anything", () => {
    const writes = ROLE_PERMISSIONS.owner.filter(
      (permission) => !permission.endsWith(":read")
    )
    expect(writes).toContain("project:write")
    for (const permission of writes) {
      expect(can("viewer", permission), permission).toBe(false)
    }
  })

  // The registry's `Permission` row (00-registry.md § Code names) names each
  // permission at the role that first holds it; a new one is named there
  // first, or this fails.
  it("is the registry's Permission row, role by role", () => {
    const registry = readFileSync(
      fileURLToPath(
        new URL(
          "../../../../../../docs/architecture/00-registry.md",
          import.meta.url
        )
      ),
      "utf8"
    )
    const row =
      registry.split("\n").find((line) => line.startsWith("| `Permission` ")) ??
      ""
    const named = new Map<string, string[]>()
    for (const [, list, role] of row.matchAll(
      /((?:`[a-z_]+:[a-z_]+`(?:, )?)+) \(`([a-z]+)`\)/g
    )) {
      named.set(
        role!,
        [...list!.matchAll(/`([a-z_:]+)`/g)].map((m) => m[1]!)
      )
    }
    LADDER.forEach((role, i) => {
      const below = i === 0 ? [] : ROLE_PERMISSIONS[LADDER[i - 1]!]
      const added = ROLE_PERMISSIONS[role].filter((p) => !below.includes(p))
      expect(named.get(role)?.toSorted(), role).toEqual(added.toSorted())
    })
    expect([...named.keys()]).toEqual([...LADDER])
  })
})

describe("atLeast", () => {
  it("ranks owner, admin, member, viewer over the full four-by-four", () => {
    // Rows are the floor; columns the role held, in the order viewer,
    // member, admin, owner. `@Roles()` and the Members rules in
    // `WorkspacesService` both rest on this one comparison.
    const table: Record<MemberRole, [boolean, boolean, boolean, boolean]> = {
      viewer: [true, true, true, true],
      member: [false, true, true, true],
      admin: [false, false, true, true],
      owner: [false, false, false, true],
    }
    for (const floor of MEMBER_ROLE) {
      LADDER.forEach((role, i) => {
        expect(atLeast(role, floor), `${role} against ${floor}`).toBe(
          table[floor][i]
        )
      })
    }
  })
})

describe("canAssignRole", () => {
  it("never grants a role above the actor's own", () => {
    expect(canAssignRole("admin", "admin")).toBe(true)
    expect(canAssignRole("admin", "member")).toBe(true)
    expect(canAssignRole("member", "admin")).toBe(false)
  })

  it("never assigns owner, because that is a transfer", () => {
    for (const role of MEMBER_ROLE) {
      expect(canAssignRole(role, "owner"), role).toBe(false)
    }
  })

  it("refuses anyone without member:set_role", () => {
    expect(canAssignRole("viewer", "viewer")).toBe(false)
    expect(canAssignRole("member", "viewer")).toBe(false)
  })
})

describe("defaults", () => {
  it("founds a workspace with its creator as owner", () => {
    expect(FOUNDING_ROLE).toBe("owner")
  })

  it("invites at a role that can do real work but not administer", () => {
    expect(DEFAULT_INVITE_ROLE).toBe("member")
    expect(can(DEFAULT_INVITE_ROLE, "project:write")).toBe(true)
    expect(can(DEFAULT_INVITE_ROLE, "member:invite")).toBe(false)
  })
})

// scope 08: a 403 names who can do the thing and what the caller is, in the
// words the product's screens use for roles.
describe("roleRefusal", () => {
  it("names everyone at or above the floor, lowest first, and the caller", () => {
    expect(roleRefusal("member", "viewer")).toBe(
      "Only members, admins and the owner can do this. You're a viewer."
    )
    expect(roleRefusal("admin", "viewer")).toBe(
      "Only admins and the owner can do this. You're a viewer."
    )
    expect(roleRefusal("admin", "member")).toBe(
      "Only admins and the owner can do this. You're a member."
    )
    expect(roleRefusal("owner", "admin")).toBe(
      "Only the owner can do this. You're an admin."
    )
  })

  it("never says the words a role floor is built from", () => {
    for (const floor of MEMBER_ROLE) {
      for (const role of MEMBER_ROLE) {
        if (atLeast(role, floor)) continue
        const sentence = roleRefusal(floor, role)
        expect(sentence, `${role} below ${floor}`).not.toMatch(
          /role|floor|or above|action/
        )
        expect(sentence).toMatch(/^Only .+ can do this\. You're an? \w+\.$/)
      }
    }
  })
})
