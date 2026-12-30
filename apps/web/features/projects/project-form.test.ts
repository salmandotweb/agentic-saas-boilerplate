import type { Project } from "@acme/shared"
import { describe, expect, it } from "vitest"

import { ApiError } from "@/lib/api"

import {
  createProjectBody,
  projectFailure,
  projectFieldErrors,
  projectPatch,
  projectSavedNotice,
  projectValues,
} from "./project-form"

const project: Project = {
  id: "proj_01j9xk3m4np6q7r8s9t0v1w2x3",
  workspace_id: "ws_01j9xk3m4np6q7r8s9t0v1w2x3",
  name: "Checkout",
  slug: "checkout",
  description: "Fewer abandoned carts.",
  state: "active",
  created_by: null,
  archived_at: null,
  created_at: "2026-09-21T08:00:00.000Z",
  updated_at: "2026-09-21T08:00:00.000Z",
}

describe("projectPatch", () => {
  const saved = projectValues(project)

  it("sends only what changed, and never archived", () => {
    expect(projectPatch(saved, saved)).toEqual({})
    const patch = projectPatch(saved, {
      ...saved,
      name: " Checkout v2 ",
      slug: "checkout-v2",
    })
    expect(patch).toEqual({ name: "Checkout v2", slug: "checkout-v2" })
    expect(patch).not.toHaveProperty("archived")
  })

  it("clears an emptied description with null", () => {
    expect(projectPatch(saved, { ...saved, description: "  " })).toEqual({
      description: null,
    })
  })
})

describe("createProjectBody", () => {
  it("leaves out what the API derives: an empty slug or description", () => {
    expect(
      createProjectBody({ name: " Billing ", slug: "", description: "" })
    ).toEqual({ name: "Billing" })
    expect(
      createProjectBody({
        name: "Billing",
        slug: "billing",
        description: "Invoices.",
      })
    ).toEqual({
      name: "Billing",
      slug: "billing",
      description: "Invoices.",
    })
  })
})

describe("projectFieldErrors and projectFailure", () => {
  it("puts a 409 on a request that sent a slug under the slug", () => {
    const error = new ApiError(409, "conflict", '"new" is reserved.')
    expect(projectFieldErrors(error, true)).toEqual({
      slug: '"new" is reserved.',
    })
    expect(projectFailure(error, true)).toBeNull()
  })

  it("leaves the plan limit to its own notice", () => {
    const error = new ApiError(403, "plan_limit_reached", "Limit.")
    expect(projectFailure(error, false)).toBeNull()
  })
})

describe("projectSavedNotice", () => {
  it("names a suffixed slug", () => {
    expect(projectSavedNotice({ slug: "checkout" }, "checkout-2")).toMatch(
      /“checkout-2”/
    )
  })
})
