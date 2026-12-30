import { readdirSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { Badge } from "@acme/ui/components/badge"
import { Button } from "@acme/ui/components/button"
import { Checkbox } from "@acme/ui/components/checkbox"
import { Input } from "@acme/ui/components/input"
import { RadioGroup, RadioGroupItem } from "@acme/ui/components/radio-group"
import { Select, SelectTrigger, SelectValue } from "@acme/ui/components/select"
import { Switch } from "@acme/ui/components/switch"
import { Textarea } from "@acme/ui/components/textarea"
import { render } from "@testing-library/react"
import type { ReactElement } from "react"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { type Theme, THEMES } from "./contrast"

/**
 * Scope 10's accessibility bar in the cascade the browser applies, not in
 * class names: on an invalid control focus is still drawn, and drawn apart
 * from the invalid state. Tailwind sorts `aria-invalid:` after
 * `focus-visible:` at the same specificity, so a class list can read right
 * and still let the invalid border and a ring of its own replace the focus
 * mark — a focused invalid field then changed nothing but its caret. Each
 * control that marks an invalid state is rendered with `aria-invalid`, its
 * own class list is compiled by the Tailwind the app builds with, from
 * `globals.css`, and the winning declarations are worked out per state:
 *
 * - invalid and at rest, the outline is `destructive` whole, and no ring
 *   (the ring is focus's alone);
 * - invalid and focused, a ring of `ring` — the colour `contrast.ts`
 *   measures — is drawn past it, so the focus is visibly a change;
 * - valid and focused, the same ring.
 *
 * In both themes. Every `packages/ui` component whose classes name
 * `aria-invalid:` is one of them, so a new field primitive joins here.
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

async function compileClasses(candidates: string[]): Promise<string> {
  const compiler = await tailwind().compile(readFileSync(GLOBALS, "utf8"), {
    base: `${UI_SRC}styles`,
    from: GLOBALS,
    onDependency: () => {},
  })
  return compiler.build(candidates)
}

/* ------------------------------------------------------------ the cascade */

type Declaration = { property: string; value: string; important: boolean }

/** A style rule of the utilities layer, in source order. */
type Rule = {
  selectors: string[]
  declarations: Declaration[]
  /** The `@media` and `@supports` it sits in. */
  conditions: string[]
  order: number
}

/** Split `text` at its top-level commas: not inside brackets or a string. */
function splitTopLevel(text: string, separator = ","): string[] {
  const parts: string[] = []
  let depth = 0
  let quote: string | null = null
  let start = 0
  for (let at = 0; at < text.length; at++) {
    const char = text[at]!
    if (char === "\\") {
      at++
      continue
    }
    if (quote) {
      if (char === quote) quote = null
      continue
    }
    if (char === '"' || char === "'") quote = char
    else if (char === "(" || char === "[") depth++
    else if (char === ")" || char === "]") depth--
    else if (char === separator && depth === 0) {
      parts.push(text.slice(start, at))
      start = at + 1
    }
  }
  parts.push(text.slice(start))
  return parts.map((part) => part.trim()).filter(Boolean)
}

/** A nested selector against its parent's, as CSS nesting resolves it. */
function nest(parents: string[] | null, selector: string): string[] {
  const own = splitTopLevel(selector)
  if (!parents) return own
  return parents.flatMap((parent) =>
    own.map((child) =>
      child.includes("&") ? child.replaceAll("&", parent) : `${parent} ${child}`
    )
  )
}

/**
 * The style rules inside `@layer utilities`, flattened: a nested rule under
 * its parent's selector, a nested `@media` or `@supports` as a condition.
 */
function utilityRules(css: string): Rule[] {
  const rules: Rule[] = []
  let at = 0

  /** The text up to the next `{`, `;` or `}` outside brackets and strings. */
  const prelude = (): { text: string; end: string } => {
    let depth = 0
    let quote: string | null = null
    const start = at
    for (; at < css.length; at++) {
      const char = css[at]!
      if (char === "\\") {
        at++
        continue
      }
      if (quote) {
        if (char === quote) quote = null
        continue
      }
      if (char === '"' || char === "'") quote = char
      else if (char === "(" || char === "[") depth++
      else if (char === ")" || char === "]") depth--
      else if (depth === 0 && (char === "{" || char === ";" || char === "}")) {
        return { text: css.slice(start, at).trim(), end: char }
      }
    }
    return { text: css.slice(start).trim(), end: "" }
  }

  const skipBlock = () => {
    let depth = 1
    for (; at < css.length && depth > 0; at++) {
      if (css[at] === "{") depth++
      else if (css[at] === "}") depth--
    }
  }

  const declaration = (text: string): Declaration | null => {
    const colon = text.indexOf(":")
    if (colon === -1) return null
    const value = text.slice(colon + 1).trim()
    return {
      property: text.slice(0, colon).trim(),
      value: value.replace(/\s*!important$/, ""),
      important: /!important$/.test(value),
    }
  }

  /** Everything up to the `}` that closes the block `at` is inside. */
  const block = (
    selectors: string[] | null,
    conditions: string[],
    inUtilities: boolean
  ) => {
    const own: Rule | null =
      selectors && inUtilities
        ? { selectors, declarations: [], conditions, order: rules.length }
        : null
    if (own) rules.push(own)
    while (at < css.length) {
      const { text, end } = prelude()
      if (end === "") return
      at++
      if (end === "{") {
        if (text.startsWith("@layer")) {
          block(
            selectors,
            conditions,
            inUtilities || /\butilities\b/.test(text)
          )
        } else if (/^@(media|supports|container)\b/.test(text)) {
          block(selectors, [...conditions, text], inUtilities)
        } else if (text.startsWith("@")) {
          skipBlock()
        } else {
          block(nest(selectors, text), conditions, inUtilities)
        }
      } else if (text && own && !text.startsWith("@")) {
        const parsed = declaration(text)
        if (parsed) own.declarations.push(parsed)
      }
      if (end === "}") return
    }
  }

  block(null, [], false)
  return rules.filter((rule) => rule.declarations.length > 0)
}

type Specificity = readonly [number, number, number]

const ZERO: Specificity = [0, 0, 0]

function compare(a: Specificity, b: Specificity): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2]
}

function maxOf(list: Specificity[]): Specificity {
  return list.reduce(
    (best, next) => (compare(next, best) > 0 ? next : best),
    ZERO
  )
}

/** Selectors Level 4 specificity, for the selectors Tailwind writes. */
function specificity(selector: string): Specificity {
  let [ids, classes, types] = [0, 0, 0]
  let at = 0
  const ident = () => {
    while (at < selector.length && /[\w-]|\\/.test(selector[at]!)) {
      at += selector[at] === "\\" ? 2 : 1
    }
  }
  const argument = (): string => {
    const start = ++at
    let depth = 1
    for (; at < selector.length && depth > 0; at++) {
      if (selector[at] === "\\") at++
      else if (selector[at] === "(") depth++
      else if (selector[at] === ")") depth--
    }
    return selector.slice(start, at - 1)
  }
  while (at < selector.length) {
    const char = selector[at]!
    if (char === "#") {
      at++
      ident()
      ids++
    } else if (char === ".") {
      at++
      ident()
      classes++
    } else if (char === "[") {
      for (; at < selector.length && selector[at] !== "]"; at++) {
        if (selector[at] === "\\") at++
      }
      at++
      classes++
    } else if (char === ":") {
      const element = selector[at + 1] === ":"
      at += element ? 2 : 1
      const start = at
      ident()
      const name = selector.slice(start, at)
      const args = selector[at] === "(" ? argument() : null
      if (element) types++
      else if (
        args !== null &&
        ["is", "not", "has", "matches"].includes(name)
      ) {
        const inner = maxOf(splitTopLevel(args).map(specificity))
        ids += inner[0]
        classes += inner[1]
        types += inner[2]
      } else if (name !== "where") classes++
    } else if (/[a-zA-Z]/.test(char)) {
      ident()
      types++
    } else at++
  }
  return [ids, classes, types]
}

/**
 * Focus as an attribute the probe sets, since jsdom decides `:focus-visible`
 * by its own heuristics. A pseudo-class only, never the escaped colon inside
 * a class name: `.aria-invalid\:focus-visible\:ring-2`.
 */
const FOCUS_PROBES: readonly [RegExp, string][] = [
  [/(?<!\\):focus-visible\b/g, "[data-probe-focus-visible]"],
  [/(?<!\\):focus-within\b/g, "[data-probe-focus-within]"],
  [/(?<!\\):focus\b(?!-)/g, "[data-probe-focus]"],
]

function probed(selector: string): string {
  return FOCUS_PROBES.reduce(
    (text, [pattern, attribute]) => text.replace(pattern, attribute),
    selector
  )
}

/** A condition a still, wide-enough page meets: only `@supports`. */
const applies = (rule: Rule) =>
  rule.conditions.every((condition) => condition.startsWith("@supports"))

function matches(element: Element, selector: string): boolean {
  if (selector.includes("::")) return false
  try {
    return element.matches(probed(selector))
  } catch {
    return false
  }
}

/** The value each property ends with on `element`, as the cascade picks it. */
function cascade(
  element: Element,
  rules: readonly Rule[]
): Map<string, string> {
  const winning = new Map<
    string,
    { value: string; rank: [number, Specificity, number] }
  >()
  for (const rule of rules) {
    if (!applies(rule)) continue
    const matched = rule.selectors.filter((selector) =>
      matches(element, selector)
    )
    if (matched.length === 0) continue
    const weight = maxOf(matched.map(specificity))
    for (const { property, value, important } of rule.declarations) {
      const rank: [number, Specificity, number] = [
        important ? 1 : 0,
        weight,
        rule.order,
      ]
      const current = winning.get(property)
      if (
        !current ||
        rank[0] > current.rank[0] ||
        (rank[0] === current.rank[0] &&
          (compare(rank[1], current.rank[1]) > 0 ||
            (compare(rank[1], current.rank[1]) === 0 &&
              rank[2] >= current.rank[2])))
      ) {
        winning.set(property, { value, rank })
      }
    }
  }
  return new Map([...winning].map(([property, { value }]) => [property, value]))
}

/** What a control draws around itself: its outline and the ring past it. */
type Mark = {
  border: string | null
  ringWidth: number
  ringColour: string | null
}

function markOf(style: Map<string, string>): Mark {
  const shadow = style.get("--tw-ring-shadow") ?? ""
  const width = /calc\((\d+(?:\.\d+)?)px\s*\+/.exec(shadow)
  const drawn = (style.get("box-shadow") ?? "").includes("--tw-ring-shadow")
  return {
    border: style.get("border-color") ?? null,
    ringWidth: drawn && width ? Number(width[1]) : 0,
    ringColour: style.get("--tw-ring-color") ?? null,
  }
}

/* ----------------------------------------------------------- the controls */

/** Each control that marks an invalid state, rendered invalid. */
const CONTROLS: Readonly<Record<string, () => ReactElement>> = {
  input: () => <Input data-probe aria-invalid aria-label="Slug" />,
  textarea: () => <Textarea data-probe aria-invalid aria-label="Description" />,
  select: () => (
    <Select>
      <SelectTrigger data-probe aria-invalid aria-label="Role">
        <SelectValue placeholder="Choose a role" />
      </SelectTrigger>
    </Select>
  ),
  checkbox: () => <Checkbox data-probe aria-invalid aria-label="Agree" />,
  switch: () => <Switch data-probe aria-invalid aria-label="Notify" />,
  "radio-group": () => (
    <RadioGroup aria-label="Plan">
      <RadioGroupItem data-probe aria-invalid value="free" aria-label="Free" />
    </RadioGroup>
  ),
  "radio-group swatch": () => (
    <RadioGroup aria-label="Colour">
      <RadioGroupItem
        data-probe
        aria-invalid
        variant="swatch"
        value="chart-1"
        aria-label="Chart 1"
      />
    </RadioGroup>
  ),
  button: () => (
    <Button data-probe aria-invalid variant="outline">
      Choose a file
    </Button>
  ),
  badge: () => (
    <Badge data-probe aria-invalid render={<a href="#plan" />}>
      Free
    </Badge>
  ),
}

/** What the focus ring of a control is drawn in: `ring`, bar one variant. */
const FOCUS_COLOUR = "var(--ring)"

let rules: Rule[] = []

beforeAll(async () => {
  const candidates = new Set<string>()
  for (const control of Object.values(CONTROLS)) {
    const { container, unmount } = render(control())
    const element = container.querySelector("[data-probe]")
    for (const name of element?.getAttribute("class")?.split(/\s+/) ?? []) {
      if (name) candidates.add(name)
    }
    unmount()
  }
  rules = utilityRules(await compileClasses([...candidates]))
})

afterEach(() => {
  document.documentElement.classList.remove("dark")
})

type State = { invalid: boolean; focused: boolean; theme: Theme }

function markIn(element: Element, { invalid, focused, theme }: State): Mark {
  document.documentElement.classList.toggle("dark", theme === "dark")
  if (invalid) element.setAttribute("aria-invalid", "true")
  else element.removeAttribute("aria-invalid")
  for (const [, attribute] of FOCUS_PROBES) {
    const name = attribute.slice(1, -1)
    if (focused) element.setAttribute(name, "")
    else element.removeAttribute(name)
  }
  return markOf(cascade(element, rules))
}

function probe(name: string): Element {
  const { container } = render(CONTROLS[name]!())
  const element = container.querySelector("[data-probe]")
  if (!element) throw new Error(`${name} rendered no [data-probe]`)
  return element
}

describe("the cascade reader", () => {
  it("finds the utilities, nested rules and conditions included", () => {
    const css = `@layer theme { :root { --x: 1 } }
@layer utilities {
  .a\\:b[aria-invalid="true"] { border-color: var(--destructive); }
  @media (hover: hover) { .h\\:c:hover { color: red; } }
  .d:is(.dark *) { background-color: var(--input); @supports (color: color-mix(in lab, red, red)) { background-color: color-mix(in oklab, var(--input) 30%, transparent); } }
  .e { &:focus-visible { outline-width: 2px } }
}
@property --tw-ring-shadow { syntax: "*"; inherits: false; }`
    const found = utilityRules(css).map(
      ({ selectors, conditions, declarations }) =>
        `${selectors.join(", ")} ${conditions.join(" ")} ${declarations
          .map(({ property }) => property)
          .join(",")}`.replace(/\s+/g, " ")
    )
    expect(found).toEqual([
      '.a\\:b[aria-invalid="true"] border-color',
      ".h\\:c:hover @media (hover: hover) color",
      ".d:is(.dark *) background-color",
      ".d:is(.dark *) @supports (color: color-mix(in lab, red, red)) background-color",
      ".e:focus-visible outline-width",
    ])
  })

  it("stands focus in for the pseudo-class, never inside a class name", () => {
    expect(
      probed(
        '.aria-invalid\\:focus-visible\\:ring-2[aria-invalid="true"]:focus-visible'
      )
    ).toBe(
      '.aria-invalid\\:focus-visible\\:ring-2[aria-invalid="true"][data-probe-focus-visible]'
    )
    expect(probed(".a:focus-within .b:focus")).toBe(
      ".a[data-probe-focus-within] .b[data-probe-focus]"
    )
  })

  it("weighs a selector as the browser does", () => {
    expect(specificity('.x\\:y[aria-invalid="true"]')).toEqual([0, 2, 0])
    expect(specificity(".x\\:y:focus-visible")).toEqual([0, 2, 0])
    expect(specificity(".dark\\:x:is(.dark *)")).toEqual([0, 2, 0])
    expect(specificity(".x:where([data-state=open])")).toEqual([0, 1, 0])
    expect(specificity("#a li::before")).toEqual([1, 0, 2])
  })

  it("lets a later rule of the same weight win, as an invalid border beats a focused one", () => {
    const element = document.createElement("input")
    element.className = "f:b i:b i:f:r r"
    element.setAttribute("aria-invalid", "true")
    element.setAttribute("data-probe-focus-visible", "")
    const style = cascade(
      element,
      utilityRules(`@layer utilities {
  .f\\:b:focus-visible { border-color: var(--ring); }
  .i\\:b[aria-invalid="true"] { border-color: var(--destructive); }
  .i\\:f\\:r[aria-invalid="true"]:focus-visible { --tw-ring-color: var(--ring); }
  .r { --tw-ring-color: var(--input); }
}`)
    )
    expect(style.get("border-color")).toBe("var(--destructive)")
    expect(style.get("--tw-ring-color")).toBe("var(--ring)")
  })
})

describe("an invalid control's focus, as the browser draws it", () => {
  it("covers every packages/ui component that marks an invalid state", () => {
    const marking = readdirSync(`${UI_SRC}components`)
      .filter((file) => file.endsWith(".tsx"))
      .filter((file) =>
        /\baria-invalid:/.test(
          readFileSync(`${UI_SRC}components/${file}`, "utf8")
        )
      )
      .map((file) => file.replace(/\.tsx$/, ""))
    const covered = new Set(
      Object.keys(CONTROLS).map((name) => name.split(" ")[0])
    )
    expect(marking.filter((name) => !covered.has(name))).toEqual([])
  })

  describe.each(THEMES)("in the %s theme", (theme) => {
    it.each(Object.keys(CONTROLS))(
      "%s: invalid at rest is a whole destructive outline with no ring",
      (name) => {
        const element = probe(name)
        const mark = markIn(element, { invalid: true, focused: false, theme })
        expect(mark.border).toBe("var(--destructive)")
        expect(mark.ringWidth).toBe(0)
      }
    )

    it.each(Object.keys(CONTROLS))(
      "%s: invalid and focused draws the focus ring past it",
      (name) => {
        const element = probe(name)
        const rest = markIn(element, { invalid: true, focused: false, theme })
        const focused = markIn(element, { invalid: true, focused: true, theme })
        // Two pixels at least: the red outline stays, so the ring past it is
        // the whole change, never a one-pixel doubling of a line.
        expect(focused.ringWidth).toBeGreaterThanOrEqual(2)
        expect(focused.ringColour).toBe(FOCUS_COLOUR)
        expect(focused).not.toEqual(rest)
      }
    )

    it.each(Object.keys(CONTROLS))(
      "%s: valid and focused draws the same ring",
      (name) => {
        const element = probe(name)
        const focused = markIn(element, {
          invalid: false,
          focused: true,
          theme,
        })
        expect(focused.ringWidth).toBeGreaterThanOrEqual(1)
        expect(focused.ringColour).toBe(FOCUS_COLOUR)
      }
    )
  })

  it("would catch an invalid ring that replaces the focus ring", () => {
    // The class list the primitives had before: the invalid halo sorted after
    // focus, so a focused invalid field kept its resting ring.
    const element = document.createElement("input")
    element.className =
      "focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive"
    document.body.append(element)
    const before = rules
    return compileClasses(element.className.split(" "))
      .then((css) => {
        rules = utilityRules(css)
        const rest = markIn(element, {
          invalid: true,
          focused: false,
          theme: "light",
        })
        const focused = markIn(element, {
          invalid: true,
          focused: true,
          theme: "light",
        })
        expect(rest.ringWidth).toBe(2)
        expect(focused.ringColour).toBe("var(--destructive)")
        expect(focused).toEqual(rest)
      })
      .finally(() => {
        rules = before
        element.remove()
      })
  })
})
