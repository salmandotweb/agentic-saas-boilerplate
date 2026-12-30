import { describe, expect, it } from "vitest"

import {
  ACTOR_TYPE,
  AI_GENERATION_STATE,
  AUDIT_EVENT,
  AUTH_TOKEN_KIND,
  CHAT_STREAM_EVENT,
  MEMBER_ROLE,
  MESSAGE_IN_FLIGHT_STATES,
  MESSAGE_ROLE,
  MESSAGE_STATE,
  MODEL_PROVIDER,
  OAUTH_PROVIDER,
  PLAN,
  THEME,
  TOOL_CALL_STATE,
} from "./enums.js"

// These assertions are about agreement with `apps/api` rather than about
// behaviour: a pgEnum's values and their order live in the database, and the
// whole point of this package is that the web and the API cannot disagree
// about them. A value is appended, never reordered or removed.

describe("MEMBER_ROLE", () => {
  it("orders the roles from most to least powerful, as a route's floor reads them", () => {
    expect([...MEMBER_ROLE]).toEqual(["owner", "admin", "member", "viewer"])
  })
})

describe("ACTOR_TYPE", () => {
  it("names a person, a machine credential and the system, in the pgEnum's order", () => {
    expect([...ACTOR_TYPE]).toEqual(["user", "service_token", "system"])
  })

  it("names no Workspace role, so an actor is never read as a membership", () => {
    for (const role of MEMBER_ROLE) {
      expect(ACTOR_TYPE).not.toContain(role)
    }
  })
})

describe("AUTH_TOKEN_KIND", () => {
  it("names what an emailed token is for, in the pgEnum's order", () => {
    expect([...AUTH_TOKEN_KIND]).toEqual(["verify_email", "password_reset"])
  })
})

describe("OAUTH_PROVIDER", () => {
  it("labels one sign-in button per provider, in the pgEnum's order", () => {
    expect([...OAUTH_PROVIDER]).toEqual(["github", "google"])
  })
})

describe("THEME", () => {
  it("offers the system's own scheme, the default, beside light and dark", () => {
    expect([...THEME]).toEqual(["system", "light", "dark"])
  })
})

describe("PLAN", () => {
  it("names the three plans a Workspace can be on, free first", () => {
    expect([...PLAN]).toEqual(["free", "pro", "enterprise"])
  })
})

describe("AUDIT_EVENT", () => {
  it("is the audit log's closed verb set, grouped by subject", () => {
    expect([...AUDIT_EVENT]).toEqual([
      "member.invited",
      "member.joined",
      "member.role_changed",
      "member.removed",
      "project.created",
      "project.archived",
      "project.restored",
      "project.deleted",
      "workspace.plan_changed",
      "conversation.created",
      "conversation.deleted",
    ])
  })

  it("names every event once, as a dotted subject and verb", () => {
    expect(new Set(AUDIT_EVENT).size).toBe(AUDIT_EVENT.length)
    for (const event of AUDIT_EVENT) {
      expect(event).toMatch(/^[a-z]+(?:_[a-z]+)*\.[a-z]+(?:_[a-z]+)*$/)
    }
  })
})

describe("MODEL_PROVIDER", () => {
  it("names the vendors a model binding can point at", () => {
    expect([...MODEL_PROVIDER]).toEqual(["anthropic", "openai"])
  })
})

describe("MESSAGE_ROLE", () => {
  it("names a Member's message and the model's reply, in the Postgres type's order", () => {
    expect([...MESSAGE_ROLE]).toEqual(["user", "assistant"])
  })
})

describe("MESSAGE_STATE", () => {
  it("goes from queued to one of three settled states, in the Postgres type's order", () => {
    expect([...MESSAGE_STATE]).toEqual([
      "queued",
      "streaming",
      "completed",
      "failed",
      "cancelled",
    ])
  })

  it("names the two states a reply is still being written in", () => {
    expect([...MESSAGE_IN_FLIGHT_STATES]).toEqual(["queued", "streaming"])
  })
})

describe("TOOL_CALL_STATE", () => {
  it("runs, then succeeds or fails", () => {
    expect([...TOOL_CALL_STATE]).toEqual(["running", "succeeded", "failed"])
  })
})

describe("CHAT_STREAM_EVENT", () => {
  it("names a stream's events, done last", () => {
    expect([...CHAT_STREAM_EVENT]).toEqual([
      "text",
      "tool_call",
      "tool_result",
      "reset",
      "done",
    ])
  })
})

describe("AI_GENERATION_STATE", () => {
  it("goes from queued to succeeded or failed, in the Postgres type's order", () => {
    expect([...AI_GENERATION_STATE]).toEqual([
      "queued",
      "running",
      "succeeded",
      "failed",
    ])
  })
})
