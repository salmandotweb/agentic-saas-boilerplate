import { readFileSync } from "node:fs"

import { describe, expect, it } from "vitest"

import { BRAND, foregroundOn } from "./theme.js"

describe("the theme", () => {
  it("keeps the brand on the one line `pnpm init:project` rewrites", () => {
    const source = readFileSync(new URL("./theme.ts", import.meta.url), "utf8")
    const lines = source.match(/^export const BRAND = "#[0-9a-f]{6}"$/gim)

    expect(lines).toEqual([`export const BRAND = "${BRAND}"`])
  })

  it("writes on the brand in white or ink, whichever reads better", () => {
    expect(foregroundOn("#4f46e5")).toBe("#ffffff")
    expect(foregroundOn("#0f172a")).toBe("#ffffff")
    expect(foregroundOn("#facc15")).toBe("#0a0a0a")
    expect(foregroundOn("#ffffff")).toBe("#0a0a0a")
  })
})
