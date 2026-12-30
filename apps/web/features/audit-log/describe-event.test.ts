import type { AuditEventEntry } from "@acme/shared"
import { AUDIT_EVENT } from "@acme/shared/constants/enums"
import { describe, expect, it } from "vitest"

import { AUDIT_EVENT_LABEL, describeAuditEvent } from "./describe-event"

const ADA = "usr_01j9xk3m4np6q7r8s9t0v1w2x3"
const GRACE = "usr_01j9xk3m4np6q7r8s9t0v1w2x4"
const members = [
  { user_id: ADA, name: "Ada Okafor" },
  { user_id: GRACE, name: "Grace Hopper" },
]

function entry(
  event: AuditEventEntry["event"],
  payload: Record<string, unknown>,
  actorId: string | null = ADA
): Pick<AuditEventEntry, "event" | "payload" | "actor"> {
  return {
    event,
    payload,
    actor: {
      type: actorId ? "user" : "system",
      id: actorId,
      display_name: actorId ? "Ada Okafor" : "System",
    },
  }
}

describe("AUDIT_EVENT_LABEL", () => {
  it("names every event the API records, in a few words", () => {
    for (const event of AUDIT_EVENT) {
      expect(AUDIT_EVENT_LABEL[event], event).toMatch(/^[A-Z][a-z ]+$/)
    }
  })
})

describe("describeAuditEvent (scope 04)", () => {
  it("says an invitation's role and never an address", () => {
    expect(
      describeAuditEvent(
        entry("member.invited", {
          invitation_id: "inv_01j9xk3m4np6q7r8s9t0v1w2x3",
          role: "member",
        }),
        members
      )
    ).toBe("Invited someone as Member")
  })

  it("tells a Member joining from a Member added", () => {
    expect(
      describeAuditEvent(
        entry("member.joined", { user_id: ADA, role: "owner" }),
        members
      )
    ).toBe("Joined as Owner")
    expect(
      describeAuditEvent(
        entry("member.joined", { user_id: GRACE, role: "viewer" }),
        members
      )
    ).toBe("Added Grace Hopper as Viewer")
  })

  it("names whose role changed, the actor's own included", () => {
    expect(
      describeAuditEvent(
        entry("member.role_changed", {
          user_id: GRACE,
          from_role: "member",
          to_role: "admin",
        }),
        members
      )
    ).toBe("Changed Grace Hopper's role from Member to Admin")
    // A transfer: the old owner steps down in the same breath.
    expect(
      describeAuditEvent(
        entry("member.role_changed", {
          user_id: ADA,
          from_role: "owner",
          to_role: "admin",
        }),
        members
      )
    ).toBe("Changed their own role from Owner to Admin")
  })

  it("tells leaving from removing, and names a Member who has gone", () => {
    expect(
      describeAuditEvent(
        entry("member.removed", { user_id: ADA, role: "member" }),
        members
      )
    ).toBe("Left the workspace")
    expect(
      describeAuditEvent(
        entry("member.removed", {
          user_id: "usr_01j9xk3m4np6q7r8s9t0v1w2x9",
          role: "member",
        }),
        members
      )
    ).toBe("Removed a former member")
  })

  it("names the Project by the name it had at the time", () => {
    const project = {
      project_id: "proj_01j9xk3m4np6q7r8s9t0v1w2x3",
      name: "Checkout",
    }
    expect(describeAuditEvent(entry("project.created", project), members)).toBe(
      "Created Checkout"
    )
    expect(
      describeAuditEvent(entry("project.archived", project), members)
    ).toBe("Archived Checkout")
    expect(
      describeAuditEvent(entry("project.restored", project), members)
    ).toBe("Restored Checkout")
    expect(describeAuditEvent(entry("project.deleted", project), members)).toBe(
      "Deleted Checkout"
    )
  })

  it("says the plan before and after, the system's change included", () => {
    expect(
      describeAuditEvent(
        entry(
          "workspace.plan_changed",
          { from_plan: "free", to_plan: "pro" },
          null
        ),
        members
      )
    ).toBe("Changed the plan from Free to Pro")
  })

  it("stays a sentence when the payload lacks what it expects", () => {
    expect(describeAuditEvent(entry("project.created", {}), members)).toBe(
      "Created a project"
    )
    expect(describeAuditEvent(entry("member.invited", {}), members)).toBe(
      "Invited someone"
    )
    expect(
      describeAuditEvent(entry("member.joined", { user_id: ADA }), members)
    ).toBe("Joined the workspace")
    expect(
      describeAuditEvent(entry("workspace.plan_changed", {}, null), members)
    ).toBe("Changed the plan")
  })
})
