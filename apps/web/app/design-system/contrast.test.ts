// @vitest-environment node
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

import { THEME } from "@acme/shared/constants/enums"
import { describe, expect, it } from "vitest"

import {
  AA_MINIMUM,
  composite,
  CONTRAST_PAIRS,
  contrastFailures,
  contrastRatio,
  pairLabel,
  parseHex,
  READABLE_FOREGROUNDS,
  readableForeground,
  readDeclarations,
  readThemes,
  type Rgb,
  THEME_BLOCKS,
  THEMES,
  UNPAIRED_TOKENS,
} from "./contrast"
import { BRAND_INPUTS, BRAND_ROLES, THEME_COLORS } from "./tokens"

/**
 * Scope 10's accessibility bar, on the stylesheet itself: every pair the
 * design system draws passes WCAG 2.2 AA in the light and the dark theme,
 * whatever brand `pnpm init:project` wrote. A token change in `globals.css`
 * that breaks one fails here, naming the pair and the ratio it reached.
 */

const GLOBALS_CSS = readFileSync(
  fileURLToPath(
    new URL("../../../../packages/ui/src/styles/globals.css", import.meta.url)
  ),
  "utf8"
)
const themes = readThemes(GLOBALS_CSS)

const WHITE: Rgb = [255, 255, 255]
const BLACK: Rgb = [0, 0, 0]

describe("contrast maths", () => {
  it("spans 1 to 21, whichever way round", () => {
    expect(contrastRatio(BLACK, WHITE)).toBeCloseTo(21, 5)
    expect(contrastRatio(WHITE, BLACK)).toBeCloseTo(21, 5)
    expect(contrastRatio(WHITE, WHITE)).toBe(1)
  })

  it("composites a tint over the surface under it", () => {
    expect(composite(BLACK, 0.1, WHITE)).toEqual([229.5, 229.5, 229.5])
    expect(composite(BLACK, 1, WHITE)).toEqual(BLACK)
  })

  it("reads three- and six-digit hex, and nothing else", () => {
    expect(parseHex("#fff")).toEqual(WHITE)
    expect(parseHex(" #000000 ")).toEqual(BLACK)
    expect(parseHex("var(--primary)")).toBeNull()
    expect(parseHex("0.125rem")).toBeNull()
  })

  it("follows a var() to the colour it names, in the theme it is read in", () => {
    const read = readThemes(`:root {
  --brand: #4f46e5;
  --ring: var(--brand);
  --loop: var(--loop);
  --radius: 0.125rem;
}
.dark {
  --brand: #818cf8;
}`)
    expect(read.light.ring).toEqual(parseHex("#4f46e5"))
    expect(read.dark.ring).toEqual(parseHex("#818cf8"))
    expect(Object.keys(read.light).sort()).toEqual(["brand", "ring"])
  })

  it("draws every theme a preference can pick, bar system, which picks one", () => {
    expect([...THEMES].sort()).toEqual(
      THEME.filter((theme) => theme !== "system").sort()
    )
  })

  it("names each pair a stylesheet falls short on, with the ratio it reached", () => {
    // A pale brand in light: its ring is lost on the page.
    const pale = GLOBALS_CSS.replace(
      /--brand: #[0-9a-f]{6};/,
      "--brand: #c7d2fe;"
    )
    expect(contrastFailures(readThemes(pale))).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^light: ring on background \(.*\): 1\.\d+ < 3$/),
      ])
    )
  })
})

describe("readableForeground", () => {
  it("picks white on a deep brand and near-black on a pale one", () => {
    expect(readableForeground("#4f46e5")).toBe(READABLE_FOREGROUNDS.white)
    expect(readableForeground("#1e3a8a")).toBe(READABLE_FOREGROUNDS.white)
    expect(readableForeground("#000")).toBe(READABLE_FOREGROUNDS.white)
    expect(readableForeground("#818cf8")).toBe(READABLE_FOREGROUNDS.ink)
    expect(readableForeground("#facc15")).toBe(READABLE_FOREGROUNDS.ink)
    expect(readableForeground("#FFFFFF")).toBe(READABLE_FOREGROUNDS.ink)
  })

  it("reaches text's 4.5:1 wherever either colour can", () => {
    // A grey ramp from black to white, one step per 5 in each channel.
    for (let level = 0; level <= 255; level += 5) {
      const brand: Rgb = [level, level, level]
      const hex = `#${level.toString(16).padStart(2, "0").repeat(3)}`
      const best = Math.max(
        ...Object.values(READABLE_FOREGROUNDS).map((fg) =>
          contrastRatio(parseHex(fg)!, brand)
        )
      )
      const picked = contrastRatio(parseHex(readableForeground(hex))!, brand)
      expect(picked, hex).toBe(best)
      if (best >= AA_MINIMUM.text) {
        expect(picked, hex).toBeGreaterThanOrEqual(AA_MINIMUM.text)
      }
    }
  })

  it("takes the better of the two in the middle tones where neither reads", () => {
    // #767676 carries white at 4.54:1 and #797979 the ink at 4.55:1; between
    // them #777777 reaches 4.48:1 with white and 4.42:1 with the ink, and
    // #787878 the other way round.
    expect(readableForeground("#767676")).toBe(READABLE_FOREGROUNDS.white)
    expect(readableForeground("#777777")).toBe(READABLE_FOREGROUNDS.white)
    expect(readableForeground("#787878")).toBe(READABLE_FOREGROUNDS.ink)
    expect(readableForeground("#797979")).toBe(READABLE_FOREGROUNDS.ink)
  })

  it("refuses a value that is not a hex colour", () => {
    expect(() => readableForeground("indigo")).toThrow(/indigo/)
    expect(() => readableForeground("var(--brand)")).toThrow()
  })

  it("chooses between the page's own paper and ink", () => {
    expect(themes.light.background).toEqual(
      parseHex(READABLE_FOREGROUNDS.white)
    )
    expect(themes.light.foreground).toEqual(parseHex(READABLE_FOREGROUNDS.ink))
  })
})

describe("the brand", () => {
  it.each(THEMES)(
    "keeps the block init:project rewrites in %s: the comment, then the two values",
    (theme) => {
      const block = GLOBALS_CSS.slice(
        GLOBALS_CSS.search(
          new RegExp(`^${THEME_BLOCKS[theme].replace(".", "\\.")} \\{`, "m")
        )
      )
      expect(block).toMatch(
        /^\s+\/\* BRAND — `pnpm init:project` rewrites the two lines below[^*]*\*\/\n\s+--brand: #[0-9a-f]{6};\n\s+--brand-foreground: #[0-9a-f]{6};\n/m
      )
    }
  )

  it.each(THEMES)(
    "writes, in %s, the foreground readableForeground picks for the brand",
    (theme) => {
      const declared = {
        ...readDeclarations(GLOBALS_CSS, THEME_BLOCKS.light),
        ...readDeclarations(GLOBALS_CSS, THEME_BLOCKS[theme]),
      }
      expect(declared["brand-foreground"]).toBe(
        readableForeground(declared.brand!)
      )
    }
  )

  it.each(THEMES)(
    "reaches the %s theme only through its roles: highlight, ring, sidebar-ring, chart-1",
    (theme) => {
      const declared = readDeclarations(GLOBALS_CSS, THEME_BLOCKS[theme])
      const roles = Object.fromEntries(
        Object.entries(declared).flatMap(([token, value]) => {
          const input = /^var\(--(brand(?:-foreground)?)\)$/.exec(value)
          return input ? [[token, input[1]]] : []
        })
      )
      expect(roles).toEqual(BRAND_ROLES)
    }
  )
})

describe("the pairs", () => {
  it("define every colour token in both themes", () => {
    for (const theme of THEMES) {
      expect(Object.keys(themes[theme]).sort()).toEqual(
        [...THEME_COLORS].sort()
      )
    }
  })

  it("name only tokens the gallery shows", () => {
    const shown = new Set(THEME_COLORS)
    const named = CONTRAST_PAIRS.flatMap((pair) =>
      [pair.fg, pair.bg, pair.tint?.token].filter(
        (token): token is string => token !== undefined
      )
    )
    expect(named.filter((token) => !shown.has(token))).toEqual([])
  })

  it("pair every colour token, or say why it has no partner", () => {
    const paired = new Set(
      CONTRAST_PAIRS.flatMap((pair) => [pair.fg, pair.bg, pair.tint?.token])
    )
    const loose = THEME_COLORS.filter(
      (token) => !paired.has(token) && !(token in UNPAIRED_TOKENS)
    )
    expect(loose).toEqual([])
    // And nothing is excused that is in fact paired.
    expect(Object.keys(UNPAIRED_TOKENS).filter((t) => paired.has(t))).toEqual(
      []
    )
  })

  it("measure the brand on its own foreground", () => {
    const [brand, foreground] = BRAND_INPUTS.map(({ token }) => token)
    expect(
      CONTRAST_PAIRS.some(
        (pair) =>
          pair.fg === foreground && pair.bg === brand && pair.kind === "text"
      )
    ).toBe(true)
  })

  it("are not listed twice", () => {
    const labels = CONTRAST_PAIRS.map((pair) => pairLabel(pair))
    expect(labels.length).toBe(new Set(labels).size)
  })
})

describe.each(THEMES)("WCAG 2.2 AA in the %s theme", (theme) => {
  it("every pair reaches its minimum", () => {
    expect(
      contrastFailures(themes).filter((failure) =>
        failure.startsWith(`${theme}: `)
      )
    ).toEqual([])
  })
})
