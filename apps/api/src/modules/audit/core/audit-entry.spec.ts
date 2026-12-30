import { describe, expect, it } from "vitest"

import { auditEntryProblem, type AuditEntryInput } from "./audit-entry.js"

const WORKSPACE = "0190d1c0-0000-7000-8000-000000000001"
const USER = "0190d1c0-0000-7000-8000-000000000002"

function entry(overrides: Partial<AuditEntryInput> = {}): AuditEntryInput {
  return {
    workspaceId: WORKSPACE,
    event: "member.joined",
    actorType: "user",
    actorId: USER,
    payload: { user_id: USER, role: "member" },
    ...overrides,
  }
}

describe("auditEntryProblem", () => {
  it("accepts a user's event that names them", () => {
    expect(auditEntryProblem(entry())).toBeNull()
  })

  it("refuses an event outside AUDIT_EVENT, whatever a cast said", () => {
    const problem = auditEntryProblem(
      entry({ event: "member.promoted" as AuditEntryInput["event"] })
    )
    expect(problem).toMatch(/not an audit event/)
  })

  it("keeps the system anonymous and every other actor named", () => {
    expect(
      auditEntryProblem(entry({ actorType: "system", actorId: USER }))
    ).toMatch(/system entry names no actor/)
    expect(
      auditEntryProblem(entry({ actorType: "system", actorId: null }))
    ).toBeNull()
    expect(
      auditEntryProblem(entry({ actorType: "service_token", actorId: null }))
    ).toMatch(/names its actor/)
  })

  it("refuses an email address anywhere in the payload", () => {
    expect(
      auditEntryProblem(entry({ payload: { invited: "ada@example.com" } }))
    ).toMatch(/never an email address/)
    expect(
      auditEntryProblem(
        entry({ payload: { people: [{ email: "ada@example.com" }] } })
      )
    ).toMatch(/never an email address/)
  })

  it("reads a project's name as the text a person wrote", () => {
    expect(
      auditEntryProblem(
        entry({ event: "project.created", payload: { name: "checkout@2.0" } })
      )
    ).toBeNull()
    expect(
      auditEntryProblem(
        entry({
          event: "project.created",
          payload: { name: "ada@example.com" },
        })
      )
    ).toBeNull()
  })
})
