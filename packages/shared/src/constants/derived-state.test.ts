import { describe, expect, it } from "vitest"

import {
  INVITATION_STATE,
  ONBOARDING_STEP,
  PROJECT_STATE,
  defaultWorkspaceName,
  invitationState,
  onboardingFacts,
  onboardingProgress,
  projectState,
} from "./derived-state.js"

const HOUR = 60 * 60 * 1_000
const now = new Date("2026-09-21T12:00:00Z")
const earlier = new Date(now.getTime() - HOUR)
const later = new Date(now.getTime() + HOUR)

describe("projectState", () => {
  it("reads active and archived off the one column that decides it", () => {
    expect(projectState({ archivedAt: null })).toBe("active")
    expect(projectState({ archivedAt: earlier })).toBe("archived")
  })

  it("takes the timestamp however the row hands it over", () => {
    expect(projectState({ archivedAt: "2026-09-20T12:00:00Z" })).toBe(
      "archived"
    )
    expect(projectState({ archivedAt: undefined })).toBe("active")
    // An empty string carries no moment, so the column is not set.
    expect(projectState({ archivedAt: "" })).toBe("active")
  })

  it("has no third state, because nothing writes one", () => {
    expect([...PROJECT_STATE]).toEqual(["active", "archived"])
  })
})

describe("invitationState", () => {
  const pending = {
    acceptedAt: null,
    revokedAt: null,
    expiresAt: later,
  }

  it("is pending while it is unspent and in date", () => {
    expect(invitationState(pending, now)).toBe("pending")
  })

  it("is expired once it is past its date", () => {
    expect(invitationState({ ...pending, expiresAt: earlier }, now)).toBe(
      "expired"
    )
  })

  it("expires on the boundary rather than a moment after it", () => {
    expect(invitationState({ ...pending, expiresAt: now }, now)).toBe("expired")
  })

  it("is accepted once it has been used", () => {
    expect(invitationState({ ...pending, acceptedAt: earlier }, now)).toBe(
      "accepted"
    )
  })

  // The precedence is the whole point of the helper. Checking `expires_at`
  // first is the tempting order, because it is the only column of the three
  // that is never null, and it gets both of these wrong.
  it("keeps an accepted invitation accepted after it goes out of date", () => {
    const spent = {
      acceptedAt: earlier,
      revokedAt: null,
      expiresAt: earlier,
    }
    expect(invitationState(spent, now)).toBe("accepted")
  })

  it("reports a row carrying both timestamps as revoked", () => {
    // The API never writes one (revoking an accepted invitation is 409); the
    // order only keeps the derivation total.
    const both = {
      acceptedAt: earlier,
      revokedAt: now,
      expiresAt: later,
    }
    expect(invitationState(both, now)).toBe("revoked")
  })

  it("reports a revoked invitation as revoked even if it lapsed first", () => {
    const takenBack = {
      acceptedAt: null,
      revokedAt: now,
      expiresAt: earlier,
    }
    expect(invitationState(takenBack, now)).toBe("revoked")
  })

  it("reads timestamps as strings the same way", () => {
    expect(
      invitationState(
        {
          acceptedAt: null,
          revokedAt: null,
          expiresAt: "2026-09-20T12:00:00Z",
        },
        now
      )
    ).toBe("expired")
  })

  it("names the four states an invitation can be in", () => {
    expect([...INVITATION_STATE]).toEqual([
      "pending",
      "accepted",
      "revoked",
      "expired",
    ])
  })
})

describe("defaultWorkspaceName", () => {
  it("names the Workspace after the owner's first name", () => {
    expect(defaultWorkspaceName("Ada Lovelace")).toBe("Ada's workspace")
    expect(defaultWorkspaceName("  Grace  Brewster Hopper ")).toBe(
      "Grace's workspace"
    )
    expect(defaultWorkspaceName("Cher")).toBe("Cher's workspace")
  })

  it("stays a valid name however long the first name is", () => {
    const name = defaultWorkspaceName("A".repeat(200))
    expect(name).toHaveLength(120)
    expect(name.endsWith("'s workspace")).toBe(true)
  })

  it("never cuts an emoji in half", () => {
    // 107 letters and a two-unit emoji: the emoji no longer fits in 108
    // units, so it is dropped whole rather than cut to a lone surrogate.
    const name = defaultWorkspaceName(`${"a".repeat(107)}\u{1F680}rest Smith`)
    expect(name).toBe(`${"a".repeat(107)}'s workspace`)
    expect(defaultWorkspaceName("\u{1F680}ada Smith")).toBe(
      "\u{1F680}ada's workspace"
    )
  })
})

describe("onboardingProgress", () => {
  // A Workspace the moment sign-up made it: the default name, its owner
  // alone, nothing invited, no Project, nothing dismissed.
  const fresh = {
    workspaceName: "Ada's workspace",
    ownerName: "Ada Lovelace",
    members: 1,
    openInvitations: 0,
    projects: 0,
    dismissedAt: null,
  }

  it("lists the three steps in the order the card shows them", () => {
    expect([...ONBOARDING_STEP]).toEqual([
      "name_workspace",
      "invite_teammate",
      "create_project",
    ])
  })

  it("waits on all three for a Workspace sign-up just made, and shows the card", () => {
    expect(onboardingProgress(fresh)).toEqual({
      steps: {
        name_workspace: false,
        invite_teammate: false,
        create_project: false,
      },
      done: 0,
      complete: false,
      hidden: false,
    })
  })

  it("ticks one step for each of a rename, an invitation and a first Project", () => {
    const renamed = { ...fresh, workspaceName: "Analytical Engines" }
    expect(onboardingProgress(renamed).steps.name_workspace).toBe(true)
    expect(onboardingProgress(renamed).done).toBe(1)

    const invited = { ...renamed, openInvitations: 1 }
    expect(onboardingProgress(invited).steps.invite_teammate).toBe(true)
    expect(onboardingProgress(invited).done).toBe(2)

    // Every step holding hides the card without anybody dismissing it.
    const started = { ...invited, projects: 1 }
    expect(onboardingProgress(started)).toEqual({
      steps: {
        name_workspace: true,
        invite_teammate: true,
        create_project: true,
      },
      done: 3,
      complete: true,
      hidden: true,
    })
  })

  it("counts a teammate who joined the same as one invited", () => {
    expect(
      onboardingProgress({ ...fresh, members: 2 }).steps.invite_teammate
    ).toBe(true)
  })

  it("counts any Project the Workspace has, however many", () => {
    expect(
      onboardingProgress({ ...fresh, projects: 3 }).steps.create_project
    ).toBe(true)
  })

  it("reads the default from the owner, not from whoever is looking", () => {
    // A viewer's own name plays no part: the owner's first name made it.
    expect(
      onboardingProgress({ ...fresh, members: 2, ownerName: "Ada Byron" }).steps
        .name_workspace
    ).toBe(false)
    // After a transfer the old default is a name somebody kept.
    expect(
      onboardingProgress({ ...fresh, ownerName: "Grace Hopper" }).steps
        .name_workspace
    ).toBe(true)
  })

  it("compares the name exactly, so a changed capital is a choice", () => {
    expect(
      onboardingProgress({ ...fresh, workspaceName: "Ada's Workspace" }).steps
        .name_workspace
    ).toBe(true)
  })

  it("has no default to compare with when the owner is not known", () => {
    expect(
      onboardingProgress({ ...fresh, ownerName: null }).steps.name_workspace
    ).toBe(true)
  })

  // Dismissing puts the card away; it does not do the steps, which stay
  // derived from the rows the Workspace actually has.
  it("hides the card once dismissed, without ticking a step", () => {
    expect(
      onboardingProgress({ ...fresh, dismissedAt: "2026-09-23T08:00:00Z" })
    ).toEqual({
      steps: {
        name_workspace: false,
        invite_teammate: false,
        create_project: false,
      },
      done: 0,
      complete: false,
      hidden: true,
    })
  })

  it("takes the dismissal however the row hands it over", () => {
    expect(
      onboardingProgress({ ...fresh, dismissedAt: new Date() }).hidden
    ).toBe(true)
    expect(
      onboardingProgress({ ...fresh, dismissedAt: undefined }).hidden
    ).toBe(false)
  })
})

describe("onboardingFacts", () => {
  const owner = { role: "owner" as const, name: "Ada Lovelace" }
  const viewer = { role: "viewer" as const, name: "Sam Okoro" }

  it("names the owner and counts every Member", () => {
    expect(onboardingFacts([viewer, owner], [])).toEqual({
      ownerName: "Ada Lovelace",
      members: 2,
      openInvitations: 0,
    })
  })

  it("counts only the pending invitations, which hold a seat", () => {
    const invitations = INVITATION_STATE.map((state) => ({ state }))
    expect(onboardingFacts([owner], invitations).openInvitations).toBe(1)
    // An expired one alone leaves the owner still inviting.
    const expired = onboardingFacts([owner], [{ state: "expired" }])
    expect(
      onboardingProgress({
        workspaceName: "Ada's workspace",
        ...expired,
        projects: 0,
        dismissedAt: null,
      }).steps.invite_teammate
    ).toBe(false)
  })

  it("takes no invitations for a caller who may not read them", () => {
    expect(onboardingFacts([owner, viewer], null)).toEqual({
      ownerName: "Ada Lovelace",
      members: 2,
      openInvitations: 0,
    })
  })

  it("has no owner to name when the Members read did not include one", () => {
    expect(onboardingFacts([viewer], null).ownerName).toBeNull()
  })
})
