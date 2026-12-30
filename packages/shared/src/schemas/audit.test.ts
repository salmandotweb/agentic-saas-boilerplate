import { describe, expect, it } from "vitest"

import { DEFAULT_PAGE_SIZE } from "../constants/app.js"
import { ACTOR_TYPE, AUDIT_EVENT } from "../constants/enums.js"
import { newId } from "../types/ids.js"
import { auditEventSchema, listAuditEventsQuerySchema } from "./audit.js"

const EVENT = {
  id: newId("evt"),
  workspace_id: newId("ws"),
  event: "member.role_changed",
  actor: { type: "user", id: newId("usr"), display_name: "Ada Lovelace" },
  payload: { user_id: newId("usr"), from: "member", to: "admin" },
  created_at: "2026-09-21T10:00:00.000Z",
} as const

describe("auditEventSchema", () => {
  it("records who changed a Member's role, and from what to what", () => {
    expect(auditEventSchema.parse(EVENT)).toEqual(EVENT)
  })

  it("reads every verb AUDIT_EVENT names and refuses any other, on event", () => {
    for (const event of AUDIT_EVENT) {
      expect(
        auditEventSchema.safeParse({ ...EVENT, event }).success,
        event
      ).toBe(true)
    }
    for (const event of ["member.left", "project.renamed", "MEMBER.JOINED"]) {
      const parsed = auditEventSchema.safeParse({ ...EVENT, event })
      expect(
        parsed.error?.issues.map((issue) => issue.path),
        event
      ).toEqual([["event"]])
    }
  })

  it("records a service token or the system as the actor, not only a user", () => {
    for (const actor of [
      { type: "service_token", id: newId("key"), display_name: "Deploy bot" },
      { type: "system", id: null, display_name: "Acme" },
    ]) {
      expect(
        auditEventSchema.safeParse({
          ...EVENT,
          event: "project.created",
          actor,
        }).success,
        actor.type
      ).toBe(true)
    }
  })

  // `display_name` is denormalised: the log has to stay readable after the
  // account or the token it names is gone.
  it("keeps the actor's name on the row", () => {
    const { display_name: _name, ...nameless } = EVENT.actor
    expect(
      auditEventSchema.safeParse({ ...EVENT, actor: nameless }).success
    ).toBe(false)
  })

  // Append only (ADR-009): a correction is another row, so there is no
  // moment a row was last changed to carry.
  it("has no updated_at, because a row is never updated", () => {
    expect(Object.keys(auditEventSchema.shape)).not.toContain("updated_at")
    expect(
      auditEventSchema.safeParse({ ...EVENT, updated_at: EVENT.created_at })
        .success
    ).toBe(false)
  })

  it("carries a payload object, empty when the event adds nothing", () => {
    expect(auditEventSchema.safeParse({ ...EVENT, payload: {} }).success).toBe(
      true
    )
    expect(
      auditEventSchema.safeParse({ ...EVENT, payload: null }).success
    ).toBe(false)
  })
})

describe("listAuditEventsQuerySchema", () => {
  it("takes no filter at all, and pages like every list", () => {
    expect(listAuditEventsQuerySchema.parse({})).toEqual({
      limit: DEFAULT_PAGE_SIZE,
    })
    expect(listAuditEventsQuerySchema.parse({ limit: "10" })).toEqual({
      limit: 10,
    })
  })

  it("filters by one event AUDIT_EVENT names, and refuses any other", () => {
    expect(
      listAuditEventsQuerySchema.parse({ event: "project.archived" }).event
    ).toBe("project.archived")
    const parsed = listAuditEventsQuerySchema.safeParse({
      event: "project.renamed",
    })
    expect(parsed.error?.issues.map((issue) => issue.path)).toEqual([["event"]])
  })

  it("filters by an actor type, or by one User or service token", () => {
    for (const actor of [...ACTOR_TYPE, newId("usr"), newId("key")]) {
      expect(listAuditEventsQuerySchema.parse({ actor }).actor, actor).toBe(
        actor
      )
    }
  })

  it("refuses an actor that is neither a type nor a User or token id", () => {
    for (const actor of [newId("ws"), newId("proj"), "owner", "usr_nope"]) {
      expect(
        listAuditEventsQuerySchema.safeParse({ actor }).success,
        actor
      ).toBe(false)
    }
  })

  it("refuses a filter the log does not offer", () => {
    expect(
      listAuditEventsQuerySchema.safeParse({ project: newId("proj") }).success
    ).toBe(false)
  })

  it("refuses a bound PostgreSQL cannot read, on that bound's own path", () => {
    for (const bound of ["from", "to"] as const)
      for (const value of [
        "0000-01-01T00:00:00Z",
        "1969-12-31T23:59:59Z",
        // 10000-01-01T13:59:59Z in UTC, written from a western offset.
        "9999-12-31T23:59:59-14:00",
        // A naive time is no instant at all.
        "2026-09-26T12:00:00",
      ]) {
        const parsed = listAuditEventsQuerySchema.safeParse({ [bound]: value })
        expect(
          parsed.error?.issues.map((issue) => issue.path),
          `${bound}=${value}`
        ).toEqual([[bound]])
      }
  })

  it.each([
    ["ends before it starts", "2026-09-26T11:59:59Z"],
    // `to` is exclusive, so a window ending where it starts holds nothing.
    ["ends where it starts", "2026-09-26T12:00:00Z"],
  ])("refuses a window that %s, on to", (_what, to) => {
    const parsed = listAuditEventsQuerySchema.safeParse({
      from: "2026-09-26T12:00:00Z",
      to,
    })
    expect(parsed.error?.issues).toEqual([
      expect.objectContaining({
        path: ["to"],
        message: "Choose an end after the start.",
      }),
    ])
  })

  it("takes either bound alone, or both in order", () => {
    const at = "2026-09-26T12:00:00Z"
    for (const window of [
      { from: at },
      { to: at },
      { from: "1970-01-01T00:00:00Z", to: "9999-12-31T23:59:59Z" },
    ]) {
      expect(
        listAuditEventsQuerySchema.safeParse(window).success,
        JSON.stringify(window)
      ).toBe(true)
    }
  })
})
