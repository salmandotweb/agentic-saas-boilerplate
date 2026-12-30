// @vitest-environment node
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

import { describe, expect, it, vi } from "vitest"

import { readThemes } from "@/app/design-system/contrast"

import { inkOf, readInk } from "./brand-image"

vi.mock("server-only", () => ({}))

const GLOBALS_CSS = readFileSync(
  fileURLToPath(
    new URL("../../../packages/ui/src/styles/globals.css", import.meta.url)
  ),
  "utf8"
)

/** A stylesheet of the same shape, with values no real palette has. */
const SAMPLE = `:root {
  --brand: #010203;
  --foreground: #0a0b0c;
  --highlight: var(--brand);
  --radius: 0.125rem;
}

.dark {
  --foreground: #f0f1f2;
}
`

describe("inkOf", () => {
  it("is a token's colour as the stylesheet defines it, in the form the renderer takes", () => {
    const ink = inkOf(SAMPLE)
    expect(ink("foreground")).toBe("rgb(10, 11, 12)")
    expect(ink("brand")).toBe("rgb(1, 2, 3)")
  })

  it("follows a token that names another, as the browser does", () => {
    expect(inkOf(SAMPLE)("highlight")).toBe("rgb(1, 2, 3)")
  })

  it("reads the dark theme over the light one when asked", () => {
    const ink = inkOf(SAMPLE, "dark")
    expect(ink("foreground")).toBe("rgb(240, 241, 242)")
    // Not redefined for dark, so the light value stands.
    expect(ink("brand")).toBe("rgb(1, 2, 3)")
  })

  it("refuses a token the stylesheet does not define as a colour", () => {
    const ink = inkOf(SAMPLE)
    expect(() => ink("paper")).toThrow(
      "globals.css defines no colour --paper for the light theme"
    )
    expect(() => ink("radius")).toThrow(/--radius/)
  })
})

describe("readInk", () => {
  it("reads the design system's own stylesheet, so a picture draws in its tokens", async () => {
    const ink = await readInk()
    const light = readThemes(GLOBALS_CSS).light

    // Every token a picture is drawn with: the tile, the lockup, the page.
    for (const token of ["foreground", "background", "primary"]) {
      expect(ink(token)).toBe(`rgb(${light[token]!.join(", ")})`)
    }
  })
})
