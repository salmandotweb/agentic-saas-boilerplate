import { describe, expect, it } from "vitest"

import { ApiError } from "@/lib/api"

import {
  createWorkspaceBody,
  savedNotice,
  workspaceFailure,
  workspaceFieldErrors,
  workspacePatch,
} from "./workspace-form"

const saved = { name: "Acme", slug: "acme" }

describe("workspacePatch", () => {
  it("sends nothing unchanged, so a slug is never resolved again", () => {
    expect(workspacePatch(saved, { name: " Acme ", slug: "acme" })).toEqual({})
    expect(workspacePatch(saved, { name: "Acme", slug: "acme-labs" })).toEqual({
      slug: "acme-labs",
    })
  })
})

describe("createWorkspaceBody", () => {
  it("sends the trimmed name, and the slug only when someone typed one", () => {
    const values = { name: "  Acme Labs ", slug: "acme-labs" }
    expect(createWorkspaceBody(values, false)).toEqual({ name: "Acme Labs" })
    expect(createWorkspaceBody(values, true)).toEqual({
      name: "Acme Labs",
      slug: "acme-labs",
    })
    expect(createWorkspaceBody({ name: "Acme", slug: " " }, true)).toEqual({
      name: "Acme",
    })
  })

  it("leaves a create's 409 without a slug above the fields", () => {
    const refusal =
      "You already own 10 workspaces. Delete one, or transfer it to another member, before creating another."
    const error = new ApiError(409, "conflict", refusal)
    const sent = createWorkspaceBody({ name: "Acme", slug: "acme" }, false)
    expect(workspaceFieldErrors(error, sent)).toEqual({})
    expect(workspaceFailure(error, sent)).toBe(refusal)
  })
})

describe("workspaceFieldErrors and workspaceFailure", () => {
  it("puts a 409 on a save that sent a slug under the slug", () => {
    const error = new ApiError(409, "conflict", '"settings" is reserved.')
    expect(workspaceFieldErrors(error, { slug: "settings" })).toEqual({
      slug: '"settings" is reserved.',
    })
    expect(workspaceFailure(error, { slug: "settings" })).toBeNull()
  })

  it("says anything else above the form", () => {
    const error = new ApiError(403, "forbidden", "Admins only.")
    expect(workspaceFieldErrors(error, { name: "X" })).toEqual({})
    expect(workspaceFailure(error, { name: "X" })).toBe("Admins only.")
  })
})

describe("savedNotice", () => {
  it("names the slug the API stored when another workspace held the one asked for", () => {
    expect(savedNotice({ slug: "acme" }, "acme-2")).toMatch(/“acme-2”/)
    expect(savedNotice({ name: "Acme" }, "acme")).toBe("Saved.")
  })
})
