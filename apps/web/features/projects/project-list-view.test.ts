import type { Project } from "@acme/shared"
import { describe, expect, it } from "vitest"

import {
  projectListQuery,
  projectListView,
  projectsInView,
} from "./project-list-view"

/**
 * Scope 03's row "Project record, list, settings": archiving a Project hides
 * it from the default `/projects` view, and the archived view lists it. The
 * API side — the default read leaving it out — is `projects.e2e-spec.ts`.
 */

const active: Project = {
  id: "proj_01j9xk3m4np6q7r8s9t0v1w2x3",
  workspace_id: "ws_01j9xk3m4np6q7r8s9t0v1w2x3",
  name: "First project",
  slug: "first-project",
  description: null,
  state: "active",
  created_by: "usr_01j9xk3m4np6q7r8s9t0v1w2x3",
  archived_at: null,
  created_at: "2026-09-21T08:00:00.000Z",
  updated_at: "2026-09-21T08:00:00.000Z",
}

const archived: Project = {
  ...active,
  id: "proj_01j9xk3m4np6q7r8s9t0v1w2x4",
  name: "Old checkout",
  slug: "old-checkout",
  state: "archived",
  archived_at: "2026-09-22T08:00:00.000Z",
}

describe("projectListView", () => {
  it("is the archived view only at ?state=archived", () => {
    expect(projectListView("archived")).toBe("archived")
    expect(projectListView(undefined)).toBe("active")
    expect(projectListView("active")).toBe("active")
    expect(projectListView(["archived", "active"])).toBe("active")
  })
})

describe("projectListQuery", () => {
  it("never asks for archived Projects in the default view", () => {
    expect(projectListQuery("active")).toEqual({ include_archived: false })
  })

  it("asks the API to add them for the archived view", () => {
    expect(projectListQuery("archived")).toEqual({ include_archived: true })
  })
})

describe("projectsInView", () => {
  it("keeps an archived Project out of the default view", () => {
    expect(projectsInView("active", [active, archived])).toEqual([active])
  })

  it("lists only the archived Projects in the archived view", () => {
    expect(projectsInView("archived", [active, archived])).toEqual([archived])
  })
})
