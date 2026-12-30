import { describe, expect, it } from "vitest"

import { listState } from "./list-state"

/**
 * A list shows its error when its query failed, never its empty state
 * (scope 10; the review queue once said "Nothing is waiting on you" with
 * the API down, because the fixtures it showed while pending were dropped
 * when the query failed and an empty list was all that was left).
 */
describe("listState", () => {
  it("is loading before anything has come back", () => {
    expect(listState({ data: undefined, isError: false })).toBe("loading")
  })

  it("is failed, not empty, when the first read fails", () => {
    expect(listState({ data: undefined, isError: true })).toBe("failed")
  })

  it("is failed, not empty, when a failed read leaves nothing to show", () => {
    expect(listState({ data: [], isError: true })).toBe("failed")
  })

  it("is empty only for a read that succeeded with no rows", () => {
    expect(listState({ data: [], isError: false })).toBe("empty")
  })

  it("keeps the rows it has when a later read fails", () => {
    expect(listState({ data: [1], isError: true })).toBe("ready")
    expect(listState({ data: [1], isError: false })).toBe("ready")
  })
})
