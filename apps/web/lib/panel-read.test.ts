import { afterEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "./api"

/**
 * A panel keeps its own failure (scope 08: the dashboard's per-panel retry):
 * `readPanel` turns a failed read into what the panel shows, and lets Next's
 * control flow — the redirect a lapsed session takes — through untouched.
 */

vi.mock("server-only", () => ({}))
vi.mock("next/navigation", () => ({
  // Next's redirect and not-found throw an error carrying a digest it
  // recognises; the real `unstable_rethrow` rethrows those.
  unstable_rethrow: (error: unknown) => {
    if (error instanceof Error && error.message === "NEXT_REDIRECT") throw error
  },
}))

const { readPanel } = await import("./panel-read")

afterEach(() => {
  vi.restoreAllMocks()
})

describe("readPanel", () => {
  it("hands back the data of a read that lands", async () => {
    expect(await readPanel(async () => [1, 2])).toEqual({
      ok: true,
      data: [1, 2],
    })
  })

  it("keeps a failed read to the panel, quoting the API's request id", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    const read = await readPanel(async () => {
      throw new ApiError(500, "internal", "Something broke.", "req_42")
    })

    expect(read).toEqual({
      ok: false,
      failure: { reference: "req_42", refusal: null },
    })
    const line = JSON.parse(String(logged.mock.calls[0]?.[0]))
    expect(line).toMatchObject({
      msg: "panel read failed",
      reference: "req_42",
      api: { status: 500, code: "internal", request_id: "req_42" },
    })
  })

  it("names the role a refusal needs", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const read = await readPanel(async () => {
      throw new ApiError(
        403,
        "forbidden",
        "Only admins and the owner can do this. You're a viewer.",
        "req_7"
      )
    })

    expect(read).toEqual({
      ok: false,
      failure: {
        reference: "req_7",
        refusal: "Only admins and the owner can do this. You're a viewer.",
      },
    })
  })

  it("makes a reference of its own when the API never answered, and logs it", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    const read = await readPanel(async () => {
      throw new TypeError("fetch failed")
    })

    expect(read.ok).toBe(false)
    const reference = read.ok ? null : read.failure.reference
    expect(reference).toMatch(/^[0-9a-f-]{36}$/)
    expect(JSON.parse(String(logged.mock.calls[0]?.[0]))).toMatchObject({
      reference,
      err: { type: "TypeError", message: "fetch failed" },
    })
  })

  it("lets a redirect through, so a lapsed session still lands on sign-in", async () => {
    await expect(
      readPanel(async () => {
        throw new Error("NEXT_REDIRECT")
      })
    ).rejects.toThrow("NEXT_REDIRECT")
  })
})
