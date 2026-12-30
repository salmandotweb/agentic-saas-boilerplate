import { describe, expect, it } from "vitest"

import { PLAN } from "../constants/enums.js"
import { RESERVED_SLUGS } from "../constants/slugs.js"
import { newId } from "../types/ids.js"
import {
  createWorkspaceSchema,
  transferWorkspaceSchema,
  updateWorkspaceSchema,
  workspaceSchema,
} from "./workspace.js"

describe("workspaceSchema", () => {
  const WORKSPACE = {
    id: newId("ws"),
    name: "Analytical Engines",
    slug: "analytical-engines",
    plan: "free",
    owner_id: newId("usr"),
    created_at: "2026-09-21T10:00:00.000Z",
    updated_at: "2026-09-21T10:00:00.000Z",
  }

  it("reads a Workspace on any plan PLAN names, and on no other", () => {
    for (const plan of PLAN) {
      expect(workspaceSchema.safeParse({ ...WORKSPACE, plan }).success).toBe(
        true
      )
    }
    expect(
      workspaceSchema.safeParse({ ...WORKSPACE, plan: "business" }).success
    ).toBe(false)
  })
})

describe("createWorkspaceSchema", () => {
  it("accepts a name on its own and derives the slug later", () => {
    expect(createWorkspaceSchema.parse({ name: "  Acme " })).toEqual({
      name: "Acme",
    })
  })

  it("leaves a reserved slug to the API's 409, so every reserved word gets one answer", () => {
    // The service refuses each word in RESERVED_SLUGS with `409 conflict`
    // (scope 02); the schema refuses none, so no reserved word is a 422.
    for (const slug of RESERVED_SLUGS) {
      expect(
        createWorkspaceSchema.safeParse({ name: "Acme", slug }).success,
        slug
      ).toBe(true)
    }
  })

  it("still refuses a slug that is not one", () => {
    expect(
      createWorkspaceSchema.safeParse({ name: "Acme", slug: "Not A Slug" })
        .success
    ).toBe(false)
  })
})

describe("updateWorkspaceSchema", () => {
  it("renames or re-slugs, either alone", () => {
    expect(updateWorkspaceSchema.parse({ name: "Analytical Engines" })).toEqual(
      { name: "Analytical Engines" }
    )
    expect(updateWorkspaceSchema.parse({ slug: "engines" })).toEqual({
      slug: "engines",
    })
  })

  it("refuses null, because a Workspace always has a name and a slug", () => {
    for (const key of ["name", "slug"]) {
      expect(
        updateWorkspaceSchema.safeParse({ [key]: null }).success,
        key
      ).toBe(false)
    }
  })

  it("leaves a reserved slug to the API on a rename too", () => {
    expect(updateWorkspaceSchema.safeParse({ slug: "settings" }).success).toBe(
      true
    )
  })
})

describe("transferWorkspaceSchema", () => {
  it("names the new owner by their usr_ id and nothing else", () => {
    expect(
      transferWorkspaceSchema.safeParse({ user_id: newId("usr") }).success
    ).toBe(true)
    // A Member has no id of its own, and a Workspace id is not a person.
    expect(
      transferWorkspaceSchema.safeParse({ user_id: newId("ws") }).success
    ).toBe(false)
    expect(transferWorkspaceSchema.safeParse({}).success).toBe(false)
  })
})
