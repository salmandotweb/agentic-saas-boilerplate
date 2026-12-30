import { describe, expect, it } from "vitest"

import { createErrorDedupe } from "./error-dedupe"

describe("createErrorDedupe", () => {
  it("reports a key once", () => {
    const alreadyReported = createErrorDedupe()

    expect(alreadyReported("req_1:Error:boom")).toBe(false)
    expect(alreadyReported("req_1:Error:boom")).toBe(true)
  })

  it("treats a different error, or a different request, as its own", () => {
    const alreadyReported = createErrorDedupe()

    expect(alreadyReported("req_1:Error:boom")).toBe(false)
    expect(alreadyReported("req_1:Error:other")).toBe(false)
    expect(alreadyReported("req_2:Error:boom")).toBe(false)
  })

  it("forgets a key once its window has passed", async () => {
    const alreadyReported = createErrorDedupe(1)

    expect(alreadyReported("req_1:Error:boom")).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(alreadyReported("req_1:Error:boom")).toBe(false)
  })
})
