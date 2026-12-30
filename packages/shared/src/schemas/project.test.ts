import { describe, expect, it } from "vitest"

import { DEFAULT_PAGE_SIZE } from "../constants/app.js"
import { RESERVED_PROJECT_SLUGS } from "../constants/slugs.js"
import { newId } from "../types/ids.js"
import {
  createProjectSchema,
  listProjectsQuerySchema,
  projectSchema,
  projectSlugSchema,
  updateProjectSchema,
} from "./project.js"

const PROJECT = {
  id: newId("proj"),
  workspace_id: newId("ws"),
  name: "Website relaunch",
  slug: "website-relaunch",
  description: null,
  state: "active",
  created_by: newId("usr"),
  archived_at: null,
  created_at: "2026-09-21T10:00:00.000Z",
  updated_at: "2026-09-21T10:00:00.000Z",
} as const

describe("projectSchema", () => {
  it("reads a Project as the API returns it", () => {
    expect(projectSchema.parse(PROJECT)).toEqual(PROJECT)
  })

  it("reads an archived Project with the moment it was archived", () => {
    const archived = {
      ...PROJECT,
      state: "archived",
      archived_at: "2026-09-22T10:00:00.000Z",
    }
    expect(projectSchema.parse(archived)).toEqual(archived)
  })

  it("keeps a Project whose creator's account is gone", () => {
    expect(
      projectSchema.parse({ ...PROJECT, created_by: null }).created_by
    ).toBeNull()
  })
})

describe("projectSlugSchema", () => {
  it.each([...RESERVED_PROJECT_SLUGS])(
    "refuses %s, a word the Project routes use",
    (slug) => {
      expect(projectSlugSchema.safeParse(slug).error?.issues).toEqual([
        expect.objectContaining({
          message: "That slug is reserved. Choose another.",
        }),
      ])
    }
  )

  it("takes a word reserved only for Workspace slugs", () => {
    // `pricing` and `projects` are in RESERVED_SLUGS, the Workspace list; a
    // Project slug is checked against its own two words and no others.
    for (const slug of ["pricing", "projects"]) {
      expect(projectSlugSchema.safeParse(slug).success, slug).toBe(true)
    }
  })
})

describe("createProjectSchema", () => {
  it("takes a name alone, trimmed, and derives the slug later", () => {
    expect(createProjectSchema.parse({ name: "  Website relaunch " })).toEqual({
      name: "Website relaunch",
    })
  })

  it.each([...RESERVED_PROJECT_SLUGS])(
    "refuses the reserved slug %s on the slug field",
    (slug) => {
      const parsed = createProjectSchema.safeParse({ name: "Website", slug })
      expect(parsed.error?.issues.map((issue) => issue.path)).toEqual([
        ["slug"],
      ])
    }
  )

  it("trims the description and keeps it under 2,000 characters", () => {
    expect(
      createProjectSchema.parse({
        name: "Website",
        description: "  Relaunch the marketing site. ",
      }).description
    ).toBe("Relaunch the marketing site.")
    expect(
      createProjectSchema.safeParse({
        name: "Website",
        description: "a".repeat(2_001),
      }).success
    ).toBe(false)
  })
})

describe("updateProjectSchema", () => {
  it("is a merge-patch: any subset, the empty one included", () => {
    expect(updateProjectSchema.parse({})).toEqual({})
    expect(updateProjectSchema.parse({ name: "Relaunch" })).toEqual({
      name: "Relaunch",
    })
  })

  it("clears the description with null, and refuses null elsewhere", () => {
    expect(updateProjectSchema.parse({ description: null })).toEqual({
      description: null,
    })
    for (const key of ["name", "slug", "archived"]) {
      expect(updateProjectSchema.safeParse({ [key]: null }).success, key).toBe(
        false
      )
    }
  })

  // There is no state column and no `/archive` verb: `archived` sets or
  // clears `archived_at`, and the state is derived from it.
  it("archives and restores with a boolean, and never writes the state", () => {
    expect(updateProjectSchema.parse({ archived: true })).toEqual({
      archived: true,
    })
    expect(updateProjectSchema.parse({ archived: false })).toEqual({
      archived: false,
    })
    for (const patch of [
      { archived: "true" },
      { state: "archived" },
      { archived_at: "2026-09-22T10:00:00Z" },
    ]) {
      expect(updateProjectSchema.safeParse(patch).success).toBe(false)
    }
  })

  it("refuses a reserved slug on a rename too", () => {
    for (const slug of RESERVED_PROJECT_SLUGS) {
      expect(updateProjectSchema.safeParse({ slug }).success, slug).toBe(false)
    }
  })
})

describe("listProjectsQuerySchema", () => {
  it("leaves archived Projects out unless the query asks for them", () => {
    expect(listProjectsQuerySchema.parse({})).toEqual({
      limit: DEFAULT_PAGE_SIZE,
      include_archived: false,
    })
    expect(listProjectsQuerySchema.parse({ include_archived: "true" })).toEqual(
      { limit: DEFAULT_PAGE_SIZE, include_archived: true }
    )
    expect(
      listProjectsQuerySchema.parse({ include_archived: "false" })
        .include_archived
    ).toBe(false)
  })

  it("refuses a flag that is not true or false, rather than guess", () => {
    for (const include_archived of ["yes", "1", "TRUE", ""]) {
      expect(
        listProjectsQuerySchema.safeParse({ include_archived }).success,
        include_archived
      ).toBe(false)
    }
  })

  it("pages like every list, and refuses a parameter it does not take", () => {
    expect(
      listProjectsQuerySchema.parse({ limit: "10", cursor: "c1" })
    ).toEqual({ limit: 10, cursor: "c1", include_archived: false })
    // `archived` is the patch's field; the list's is `include_archived`.
    expect(
      listProjectsQuerySchema.safeParse({ archived: "true" }).success
    ).toBe(false)
  })
})
