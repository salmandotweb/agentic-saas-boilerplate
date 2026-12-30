import { describe, expect, it } from "vitest"

import { DEFAULT_PAGE_SIZE } from "../constants/app.js"
import { newId } from "../types/ids.js"
import {
  __camel__Schema,
  create__Pascal__Schema,
  list__Pascals__QuerySchema,
  update__Pascal__Schema,
} from "./__kebab__.js"

const SAMPLE = {
  id: newId("__prefix__"),
  workspace_id: newId("ws"),
  name: "First one",
  created_by: newId("usr"),
  created_at: "2026-09-21T10:00:00.000Z",
  updated_at: "2026-09-21T10:00:00.000Z",
} as const

describe("__camel__Schema", () => {
  it("reads one as the API returns it", () => {
    expect(__camel__Schema.parse(SAMPLE)).toEqual(SAMPLE)
  })

  it("reads one whose creator is gone", () => {
    const orphaned = { ...SAMPLE, created_by: null }
    expect(__camel__Schema.parse(orphaned)).toEqual(orphaned)
  })

  it("refuses an id of another prefix and a key it does not know", () => {
    expect(
      __camel__Schema.safeParse({ ...SAMPLE, id: newId("ws") }).success
    ).toBe(false)
    expect(__camel__Schema.safeParse({ ...SAMPLE, extra: 1 }).success).toBe(
      false
    )
  })
})

describe("create__Pascal__Schema", () => {
  it("takes a name and nothing else", () => {
    expect(create__Pascal__Schema.parse({ name: "First one" })).toEqual({
      name: "First one",
    })
    expect(
      create__Pascal__Schema.safeParse({ name: "First one", id: SAMPLE.id })
        .success
    ).toBe(false)
  })

  it("refuses a missing or empty name", () => {
    expect(create__Pascal__Schema.safeParse({}).success).toBe(false)
    expect(create__Pascal__Schema.safeParse({ name: "" }).success).toBe(false)
  })
})

describe("update__Pascal__Schema", () => {
  it("is a merge-patch: every key is optional, none is unknown", () => {
    expect(update__Pascal__Schema.parse({})).toEqual({})
    expect(update__Pascal__Schema.parse({ name: "Renamed" })).toEqual({
      name: "Renamed",
    })
    expect(update__Pascal__Schema.safeParse({ workspace_id: 1 }).success).toBe(
      false
    )
  })
})

describe("list__Pascals__QuerySchema", () => {
  it("defaults the page size and refuses a parameter it does not know", () => {
    expect(list__Pascals__QuerySchema.parse({}).limit).toBe(DEFAULT_PAGE_SIZE)
    expect(list__Pascals__QuerySchema.safeParse({ page: "2" }).success).toBe(
      false
    )
  })
})
