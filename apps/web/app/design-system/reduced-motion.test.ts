import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { describe, expect, it } from "vitest"

/**
 * Scope 10's reduced-motion bar, read from the stylesheet the app builds
 * rather than from class names: `tw-animate-css` ships no
 * `prefers-reduced-motion` rule and `shadcn/tailwind.css` only one for its
 * shimmer, so a primitive that slides or a spinner that turns would keep
 * moving for a reader who asked for less. `globals.css` holds one rule for
 * all of them, and this compiles it with the Tailwind the app uses and checks
 * that the rule is there, reaches every element and outranks any utility.
 */

const HERE = fileURLToPath(import.meta.url)
const UI_SRC = `${resolve(dirname(HERE), "../../../../packages/ui/src")}/`
const GLOBALS = `${UI_SRC}styles/globals.css`

/** The slice of `@tailwindcss/node` this uses. */
type TailwindNode = {
  compile(
    css: string,
    options: {
      base: string
      from: string
      onDependency: (path: string) => void
    }
  ): Promise<{ build(candidates: string[]): string }>
}

/** The Tailwind `@tailwindcss/postcss` compiles the app's stylesheet with. */
function tailwind(): TailwindNode {
  const fromWeb = createRequire(HERE)
  const fromPostcss = createRequire(fromWeb.resolve("@tailwindcss/postcss"))
  return fromPostcss("@tailwindcss/node") as TailwindNode
}

/** The classes that move something: a spinner, a skeleton, an overlay, a rail. */
const MOVING = [
  "animate-spin",
  "animate-pulse",
  "animate-in",
  "fade-in-0",
  "zoom-in-95",
  "transition-all",
  "duration-200",
]

async function compiled(): Promise<string> {
  const compiler = await tailwind().compile(readFileSync(GLOBALS, "utf8"), {
    base: `${UI_SRC}styles`,
    from: GLOBALS,
    onDependency: () => {},
  })
  return compiler.build(MOVING)
}

const REDUCED = "@media (prefers-reduced-motion: reduce)"

/** The body of every block that opens with `head`, braces balanced. */
function blocksOf(css: string, head: string): string[] {
  const bodies: string[] = []
  let from = 0
  for (;;) {
    const start = css.indexOf(head, from)
    if (start === -1) return bodies
    const open = css.indexOf("{", start)
    let depth = 0
    let index = open
    for (; index < css.length; index++) {
      if (css[index] === "{") depth++
      if (css[index] === "}" && --depth === 0) break
    }
    bodies.push(css.slice(open + 1, index).replace(/\s+/g, " "))
    from = index
  }
}

/**
 * The reduced-motion rule that reaches every element: `shadcn/tailwind.css`
 * has one of its own for `.shimmer` alone, which is not it.
 */
function universalRule(css: string): string | undefined {
  return blocksOf(css, REDUCED).find((body) =>
    /(^|\s)\*\s*,\s*\*::before\s*,\s*\*::after\s*\{/.test(body)
  )
}

describe("reduced motion", () => {
  it("stops every animation and transition for a reader who asked for less", async () => {
    const css = await compiled()
    // The utilities this is here to quiet are in the build at all.
    expect(css).toContain(".animate-spin")
    expect(css).toContain(".transition-all")

    // Every element and both pseudo-elements, not a list of components.
    const reduced = universalRule(css)
    expect(
      reduced,
      "globals.css has no reduced-motion rule for every element"
    ).toBeDefined()
    // Important, so it outranks a utility wherever that utility is layered.
    for (const declaration of [
      "animation-duration: 0.01ms !important",
      "animation-iteration-count: 1 !important",
      "transition-duration: 0.01ms !important",
      "scroll-behavior: auto !important",
    ]) {
      expect(reduced!, declaration).toContain(declaration)
    }
  })

  it("keeps a near-zero duration, never `none`, so an overlay's exit still ends", async () => {
    const rule = universalRule(await compiled())
    expect(rule).toBeDefined()
    expect(rule).not.toMatch(/animation\s*:\s*none/)
    expect(rule).not.toMatch(/transition\s*:\s*none/)
  })
})
