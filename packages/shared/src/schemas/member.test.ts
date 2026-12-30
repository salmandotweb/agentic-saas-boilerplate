import { describe, expect, it } from "vitest"

import { INVITATION_STATE } from "../constants/derived-state.js"
import { MEMBER_ROLE } from "../constants/enums.js"
import { newId } from "../types/ids.js"
import {
  acceptedInvitationSchema,
  grantableRoleSchema,
  invitationPreviewSchema,
  invitationSchema,
  inviteMemberSchema,
  memberSchema,
  updateMemberSchema,
} from "./member.js"

/** A well-formed id body, to try under a `mem_` prefix no entity has. */
const ID_BODY = newId("usr").slice("usr_".length)

const MEMBER = {
  workspace_id: newId("ws"),
  user_id: newId("usr"),
  email: "sam@example.com",
  name: "Sam Okoro",
  avatar_url: null,
  role: "member",
  created_at: "2026-09-21T10:00:00.000Z",
} as const

describe("memberSchema", () => {
  it("is the (workspace_id, user_id) pair with a role, and no id of its own", () => {
    expect(memberSchema.parse(MEMBER)).toEqual(MEMBER)
    expect(Object.keys(memberSchema.shape)).not.toContain("id")
    expect(
      memberSchema.safeParse({ ...MEMBER, id: `mem_${ID_BODY}` }).success
    ).toBe(false)
  })

  it("reads a Member of every role, the owner included", () => {
    for (const role of MEMBER_ROLE) {
      expect(memberSchema.parse({ ...MEMBER, role }).role).toBe(role)
    }
  })

  it("names the User by a usr_ id and calls joining created_at", () => {
    expect(
      memberSchema.safeParse({ ...MEMBER, user_id: newId("ws") }).success
    ).toBe(false)
    const { created_at, ...rest } = MEMBER
    expect(
      memberSchema.safeParse({ ...rest, joined_at: created_at }).success
    ).toBe(false)
  })
})

describe("grantableRoleSchema", () => {
  // Ownership is transferred from the owner, never handed out with an email
  // or a role change, so every role but owner is grantable and no other.
  it("grants every role but owner, in MEMBER_ROLE's order", () => {
    expect(grantableRoleSchema.options).toEqual(
      MEMBER_ROLE.filter((role) => role !== "owner")
    )
  })
})

describe("inviteMemberSchema", () => {
  it("invites by a lower-cased address to a grantable role", () => {
    expect(
      inviteMemberSchema.parse({ email: "Sam@Example.COM", role: "viewer" })
    ).toEqual({ email: "sam@example.com", role: "viewer" })
  })

  it("refuses an invitation to own the Workspace, on the role", () => {
    const parsed = inviteMemberSchema.safeParse({
      email: "sam@example.com",
      role: "owner",
    })
    expect(parsed.error?.issues.map((issue) => issue.path)).toEqual([["role"]])
  })
})

describe("updateMemberSchema", () => {
  it("changes a role to any grantable one, and never to owner", () => {
    for (const role of grantableRoleSchema.options) {
      expect(updateMemberSchema.safeParse({ role }).success, role).toBe(true)
    }
    expect(updateMemberSchema.safeParse({ role: "owner" }).success).toBe(false)
  })
})

const INVITATION = {
  id: newId("inv"),
  workspace_id: newId("ws"),
  email: "sam@example.com",
  role: "viewer",
  state: "pending",
  invited_by: newId("usr"),
  expires_at: "2026-09-28T10:00:00.000Z",
  accepted_at: null,
  revoked_at: null,
  created_at: "2026-09-21T10:00:00.000Z",
} as const

describe("invitationSchema", () => {
  it("names the inviter by a usr_ id, and not as a Member", () => {
    expect(invitationSchema.parse(INVITATION)).toEqual(INVITATION)
    expect(
      invitationSchema.safeParse({
        ...INVITATION,
        invited_by: `mem_${ID_BODY}`,
      }).success
    ).toBe(false)
  })

  it("keeps an invitation whose inviter's account is gone", () => {
    expect(
      invitationSchema.parse({ ...INVITATION, invited_by: null }).invited_by
    ).toBeNull()
  })

  it("carries the timestamps its state is derived from, and never the token", () => {
    expect(
      invitationSchema.parse({
        ...INVITATION,
        state: "accepted",
        accepted_at: "2026-09-22T10:00:00.000Z",
      }).accepted_at
    ).toBe("2026-09-22T10:00:00.000Z")
    expect(
      invitationSchema.safeParse({ ...INVITATION, token: "t" }).success
    ).toBe(false)
  })
})

const PREVIEW = {
  workspace_name: "Ada's workspace",
  workspace_slug: "adas-workspace",
  invited_by_name: "Ada Lovelace",
  masked_email: "s•••@example.com",
  role: "member",
  state: "pending",
  expires_at: "2026-09-30T00:56:25.700Z",
} as const

describe("invitationPreviewSchema", () => {
  it.each([...INVITATION_STATE])("describes a %s invitation", (state) => {
    expect(invitationPreviewSchema.parse({ ...PREVIEW, state })).toEqual({
      ...PREVIEW,
      state,
    })
  })

  it("keeps a preview whose inviter's account is gone", () => {
    expect(
      invitationPreviewSchema.parse({ ...PREVIEW, invited_by_name: null })
        .invited_by_name
    ).toBeNull()
  })

  it("refuses an invitation to own the Workspace", () => {
    expect(
      invitationPreviewSchema.safeParse({ ...PREVIEW, role: "owner" }).success
    ).toBe(false)
  })

  it("never carries the token or the full address", () => {
    for (const extra of [{ token: "t" }, { email: "sam@example.com" }]) {
      expect(
        invitationPreviewSchema.safeParse({ ...PREVIEW, ...extra }).success
      ).toBe(false)
    }
  })
})

describe("acceptedInvitationSchema", () => {
  it("names the Workspace joined, by its ws_ id, and the role held there", () => {
    const accepted = {
      workspace_id: newId("ws"),
      workspace_name: "Ada's workspace",
      workspace_slug: "adas-workspace",
      role: "member",
    }
    expect(acceptedInvitationSchema.parse(accepted)).toEqual(accepted)
    expect(
      acceptedInvitationSchema.safeParse({
        ...accepted,
        workspace_id: newId("usr"),
      }).success
    ).toBe(false)
  })
})
