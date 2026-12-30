// @vitest-environment node
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

import ts from "typescript"
import { describe, expect, it } from "vitest"

import { CONTRAST_PAIRS, READABLE_FOREGROUNDS } from "./contrast"
import { GALLERY_COMPONENTS, GALLERY_SECTIONS } from "./gallery"
import {
  COLOR_TOKENS,
  SURFACE_UTILITIES,
  THEME_VALUES,
  TYPE_SCALE,
} from "./tokens"

/**
 * The drift detector's own drift check (scope 10 § UI): the gallery lists
 * every component `packages/ui` ships and every token `globals.css`
 * defines, so a primitive or a token added without a place in the gallery
 * fails here, not in review.
 */

const UI_SRC = fileURLToPath(
  new URL("../../../../packages/ui/src/", import.meta.url)
)
const GLOBALS_CSS = readFileSync(`${UI_SRC}styles/globals.css`, "utf8")

const componentFiles = readdirSync(`${UI_SRC}components`)
  .filter((file) => file.endsWith(".tsx"))
  .map((file) => file.replace(/\.tsx$/, ""))

/**
 * Every class in `source` that draws a focus mark — a ring, an inset ring, a
 * border or an outline under `focus:`, `focus-visible:` or `focus-within:`
 * (a group's or a peer's included), whole: `focus-visible:ring-ring`.
 */
function focusMarks(source: string): string[] {
  return source.split(/[\s"'`{}(),]+/).filter((token) => {
    const parts = token.split(":")
    const utility = parts.pop() ?? ""
    return (
      parts.some((variant) =>
        /^(group-|peer-)?focus(-visible|-within)?(\/[\w-]+)?$/.test(variant)
      ) && /^(ring|inset-ring|border|outline)-/.test(utility)
    )
  })
}

/** Where a class list names a mark's colour at a fraction of its strength. */
const FADED = /\/\d+$/

/**
 * A variant for an invalid state, however it is spelled: the control's own
 * (`aria-invalid:`, `aria-[invalid=true]:`, `data-invalid:`, `invalid:`,
 * `user-invalid:`), a group's or a peer's, or a wrapper's that holds one
 * (`has-aria-invalid:`, `has-[[aria-invalid=true]]:`).
 */
const INVALID_VARIANT =
  /^(?:(?:group|peer)-)?(?:aria-invalid|aria-\[invalid[^\]]*\]|data-invalid|data-\[invalid[^\]]*\]|user-invalid|invalid)(?:\/[\w-]+)?$|^has-(?:aria-invalid|data-invalid|\[.*invalid.*\])$/

/** A line drawn round a control: a border, a ring, an inset ring, an outline. */
const OUTLINE_UTILITY = /^(?:border(?:-[xytrblse])?|ring|inset-ring|outline)-/

/**
 * Every class in `source` that draws a control's outline — the only thing
 * that shows where a text field, a select, a checkbox or a radio is, and the
 * switch's empty track — in `input` at a fraction of its strength:
 * `border-input/50`, `dark:data-unchecked:bg-input/80`; and an invalid
 * control's outline, in whatever colour, faded, under any variant that marks
 * the invalid state: `dark:aria-invalid:border-destructive/50`,
 * `data-[invalid=true]:outline-destructive/40`. A fill behind a value
 * (`dark:bg-input/30`) is a tint, which `contrast.ts` pairs as one.
 */
function fadedOutlines(source: string): string[] {
  return source.split(/[\s"'`{}(),]+/).filter((token) => {
    const parts = token.split(":")
    const utility = parts.pop() ?? ""
    return (
      /^(border(-[xytrblse])?|ring|inset-ring|outline)-input\/\d+$/.test(
        utility
      ) ||
      (/^bg-input\/\d+$/.test(utility) && parts.includes("data-unchecked")) ||
      (OUTLINE_UTILITY.test(utility) &&
        FADED.test(utility) &&
        parts.some((variant) => INVALID_VARIANT.test(variant)))
    )
  })
}

/**
 * Every outline in `destructive` at a fraction of its strength in a class
 * list that draws focus — a control's own, in whatever state:
 * `border-destructive/40` on a field marked invalid by a prop rather than
 * `aria-invalid`. Red is then the one line that shows where the control is,
 * so it is the token whole, the pair `contrast.ts` measures. A panel's or a
 * chip's red hairline, in a list that takes no focus, is not a control's.
 */
function fadedDestructiveOutlines(list: string): string[] {
  if (focusMarks(list).length === 0) return []
  return list.split(/[\s"'`{}(),]+/).filter((token) => {
    const utility = token.split(":").pop() ?? ""
    return OUTLINE_UTILITY.test(utility) && /-destructive\/\d+$/.test(utility)
  })
}

/** A focus variant: a group's or a peer's included, named or not. */
const FOCUS_VARIANT = /^(group-|peer-)?focus(-visible|-within)?(\/[\w-]+)?$/
/** The item a menu, a select or the palette has the keyboard on. */
const HIGHLIGHT_VARIANT = /^data-(highlighted|\[selected=true\])$/

/**
 * The class lists in a file, one per element: each `cn()` or `cva()` call
 * whole — a cva's base and its variants style one control — and each string
 * or template outside one.
 */
function classLists(file: string, text: string): string[] {
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  )
  const lists: string[] = []
  const visit = (node: ts.Node) => {
    if (
      (ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        ["cn", "cva"].includes(node.expression.text)) ||
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateExpression(node)
    ) {
      lists.push(node.getText(source))
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return lists
}

/**
 * Every class in `source` that sets a ring — its width, colour or offset —
 * under a state other than focus or the keyboard's highlight:
 * `aria-invalid:ring-destructive/20`, `data-checked:ring-2`. Tailwind sorts
 * an attribute or data variant after `focus-visible:` at the same
 * specificity, so on a focused control such a class replaces the focus
 * ring's colour or width rather than adding to it; a hover ring passes for
 * focus. A class with no variant sorts first and cannot.
 */
function stateRings(source: string): string[] {
  return source.split(/[\s"'`{}(),]+/).filter((token) => {
    const parts = token.split(":")
    const utility = parts.pop() ?? ""
    return (
      parts.length > 0 &&
      /^(ring|inset-ring|ring-offset)(-|$)/.test(utility) &&
      !parts.some(
        (variant) =>
          FOCUS_VARIANT.test(variant) || HIGHLIGHT_VARIANT.test(variant)
      )
    )
  })
}

/**
 * Whether `list`'s focus draws a border and nothing past it — no ring, inset
 * ring or outline — so a state that recolours the border takes the whole mark.
 */
function borderOnlyFocus(list: string): boolean {
  const marks = focusMarks(list).map((mark) => mark.split(":").pop()!)
  return (
    marks.some((mark) => mark.startsWith("border-")) &&
    !marks.some((mark) => /^(ring|inset-ring|outline)-/.test(mark))
  )
}

/** A path as the repository names it. */
function repositoryPath(file: string): string {
  return file.replace(WEB_ROOT, "apps/web/").replace(UI_SRC, "packages/ui/src/")
}

/** A focused or highlighted state drawn as a background. */
const FOCUS_TINT = /\b(focus|data-\[selected=true\]|data-highlighted):bg-/
/** The same state drawn as a line, which can reach 3:1 where a tint cannot. */
const FOCUS_MARK =
  /\b(focus|data-\[selected=true\]|data-highlighted):(inset-ring|ring|border|outline)\b/

/**
 * A colour class that names no token: Tailwind's own palette, which
 * `@import "tailwindcss"` still ships, or a literal in an arbitrary value.
 */
const PALETTE_CLASS = new RegExp(
  String.raw`(?<![\w-])(?:bg|text|border(?:-[xytrblse])?|ring|ring-offset|inset-ring|outline|fill|stroke|from|via|to|decoration|divide|placeholder|caret|accent|shadow|inset-shadow|drop-shadow)-(?:black|white|slate|gray|zinc|neutral|stone|mauve|olive|mist|taupe|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-\d{2,3})?(?:\/\d+)?(?![\w-])`,
  "g"
)
const LITERAL_COLOUR_CLASS =
  /[\w-]+-\[(?:#[0-9a-f]{3,8}|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\()[^\]]*\]/gi

const WEB_ROOT = fileURLToPath(new URL("../../", import.meta.url))

/** A whole string that is a colour: `#01764a`, `rgb(0 0 0)`, `oklch(0.7 …)`. */
const COLOUR_LITERAL =
  /^\s*(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[\d.]+[^)]*\))\s*$/i
/** A colour keyword where a style names one; a token is `var(--x)`. */
const NAMED_COLOUR =
  /^\s*(?:black|white|red|green|blue|yellow|orange|purple|pink|gr[ae]y|silver|maroon|navy|teal|olive|lime|aqua|fuchsia|cyan|magenta|brown|gold|indigo|violet)\s*$/i

/** Data, not design: a colour in a fixture is what the API would send. */
function isDataFixture(file: string): boolean {
  return /[\\/]fixtures\.ts$/.test(file)
}

/**
 * The one module that names colours on purpose: the two text colours a brand
 * can take, which `readableForeground` picks between and `init:project`
 * writes back into `globals.css`. Nothing else in it may name one.
 */
function isReadableForeground(file: string, value: string): boolean {
  return (
    /[\\/]design-system[\\/]contrast\.ts$/.test(file) &&
    (Object.values(READABLE_FOREGROUNDS) as string[]).includes(value.trim())
  )
}

/** A class that paints the brand: `highlight` as a fill, a text or a line. */
const BRAND_CLASS =
  /(?<![\w-])(?:[\w[\]=/.-]+:)*(?:bg|text|border(?:-[xytrblse])?|ring|inset-ring|outline|fill|stroke|from|via|to|decoration|shadow|caret|accent)-highlight(?:-foreground)?(?:\/\d+)?(?![\w-])/g

/** The variants that are the brand, by name: a caller asks for one. */
const BRAND_VARIANTS = new Set(["highlight", "cta-highlight"])

/**
 * Every class in `text` that paints the brand anywhere but the value of a
 * variant named for it (`highlight: "bg-highlight …"` in a `cva`).
 */
function unaskedBrand(file: string, text: string): string[] {
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  )
  const found: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node)) {
      const variant =
        ts.isPropertyAssignment(node.parent) &&
        node.parent.initializer === node &&
        (ts.isIdentifier(node.parent.name) ||
          ts.isStringLiteral(node.parent.name))
          ? node.parent.name.text
          : null
      if (variant === null || !BRAND_VARIANTS.has(variant)) {
        found.push(...[...node.text.matchAll(BRAND_CLASS)].map(([m]) => m))
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

/**
 * Colours `file` names outside a class: a string that is a colour, anywhere,
 * and a colour keyword as an inline `style` value.
 */
function literalColours(file: string): string[] {
  const text = readFileSync(file, "utf8")
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  )
  const found: string[] = []
  const report = (node: ts.Node, value: string) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart())
    found.push(`${line + 1}: ${value.trim()}`)
  }
  const inStyle = (node: ts.Node) => {
    for (let at = node.parent; at; at = at.parent) {
      if (ts.isJsxAttribute(at)) return at.name.getText() === "style"
    }
    return false
  }
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (COLOUR_LITERAL.test(node.text)) report(node, node.text)
      else if (NAMED_COLOUR.test(node.text) && inStyle(node)) {
        report(node, node.text)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

/**
 * An arbitrary value for a type size, a face, a line height, tracking or a
 * corner: the type scale, the faces and `--radius` are tokens, and only a
 * layout value may be arbitrary (AGENTS.md § Styling). A colour in brackets
 * is `LITERAL_COLOUR_CLASS`'s.
 */
const ARBITRARY_TYPE_OR_CORNER =
  /(?<![\w-])(?:[\w[\]=/.-]+:)*(?:text|font|leading|tracking|rounded(?:-[trblse]{1,2})?)-\[(?!#|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\()[^\]]+\]/g

/** Every source file under `dir`, skipping dependencies, builds and tests. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}${entry.name}`
    if (entry.isDirectory()) {
      return ["node_modules", ".next", "dist"].includes(entry.name)
        ? []
        : sourceFiles(`${path}/`)
    }
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
      ? [path]
      : []
  })
}

/** The body of the one `@theme inline { … }` block. */
function themeBlock(): string {
  const start = GLOBALS_CSS.indexOf("@theme inline {")
  return GLOBALS_CSS.slice(start, GLOBALS_CSS.indexOf("\n}", start))
}

describe("the gallery's components", () => {
  it("list every file in packages/ui/src/components, and no other", () => {
    expect(Object.keys(GALLERY_COMPONENTS).sort()).toEqual(
      componentFiles.sort()
    )
  })

  it("each sit in a section the gallery renders", () => {
    const sections = new Set<string>(GALLERY_SECTIONS.map(({ id }) => id))
    const homeless = Object.entries(GALLERY_COMPONENTS)
      .filter(([, { section }]) => !sections.has(section))
      .map(([name]) => name)
    expect(homeless).toEqual([])
  })

  it("draw a visible focus wherever they take the keyboard", () => {
    // A focus style of their own, or only the Button primitive's.
    const silent = Object.entries(GALLERY_COMPONENTS)
      .filter(([, { interactive }]) => interactive)
      .map(([name]) => name)
      .filter((name) => {
        const source = readFileSync(`${UI_SRC}components/${name}.tsx`, "utf8")
        return (
          !/\b(focus-visible|focus-within|focus):/.test(source) &&
          !source.includes('from "@acme/ui/components/button"')
        )
      })
    expect(silent).toEqual([])
  })

  it("never let a tint be the only focus cue", () => {
    // A highlighted menu, select or command item sits on `accent`, which is a
    // shade off `popover`; the focus has to be a ring or a border as well.
    const tintOnly = Object.entries(GALLERY_COMPONENTS)
      .filter(([, { interactive }]) => interactive)
      .flatMap(([name]) => {
        const source = readFileSync(`${UI_SRC}components/${name}.tsx`, "utf8")
        return [...source.matchAll(/"[^"\n]*"/g)]
          .map(([classes]) => classes)
          .filter(
            (classes) => FOCUS_TINT.test(classes) && !FOCUS_MARK.test(classes)
          )
          .map((classes) => `${name}: ${classes.slice(0, 60)}…`)
      })
    expect(tintOnly).toEqual([])
  })

  it("never fade a focus mark, so each is a token pair contrast.ts measures", () => {
    // Scope 10 § Accessibility: focus is always visible, at SC 1.4.11's
    // 3:1. A ring at /30 over a white page is about 1.5:1 whatever its
    // colour, so a mark is drawn at full strength and its colour is paired.
    const faded = [...sourceFiles(WEB_ROOT), ...sourceFiles(UI_SRC)]
      .flatMap((file) =>
        focusMarks(readFileSync(file, "utf8"))
          .filter((mark) => FADED.test(mark))
          .map(
            (mark) =>
              `${file.replace(WEB_ROOT, "apps/web/").replace(UI_SRC, "packages/ui/src/")}: ${mark}`
          )
      )
      .sort()
    expect(faded).toEqual([])
  })

  it("draw every focus mark in a colour contrast.ts measures", () => {
    // The colour of each mark — `ring`, `destructive`, `sidebar-ring` — is
    // the foreground of a pair, so it holds its minimum in both themes.
    const measured = new Set(CONTRAST_PAIRS.map((pair) => pair.fg))
    const colours = new Set(COLOR_TOKENS)
    const unmeasured = [
      ...new Set(
        [...sourceFiles(WEB_ROOT), ...sourceFiles(UI_SRC)].flatMap((file) =>
          focusMarks(readFileSync(file, "utf8")).map((mark) =>
            mark
              .split(":")
              .pop()!
              .replace(/^(ring|inset-ring|border|outline)-/, "")
          )
        )
      ),
    ].filter((token) => colours.has(token) && !measured.has(token))
    expect(unmeasured).toEqual([])
  })

  it("find a faded focus mark when one appears", () => {
    expect(
      focusMarks(
        'cn("outline-none focus-visible:ring-2 focus-visible:ring-ring/30 group-focus-within/row:border-primary/40 focus:inset-ring-ring aria-invalid:ring-destructive/20 hover:ring-ring/30")'
      ).filter((mark) => FADED.test(mark))
    ).toEqual([
      "focus-visible:ring-ring/30",
      "group-focus-within/row:border-primary/40",
    ])
  })

  it("leave the ring to focus alone, so no other state replaces or fades it", () => {
    // Scope 10 § Accessibility: visible focus on every control, an invalid
    // or a checked one included. `aria-invalid:ring-destructive/20` sorted
    // after `focus-visible:ring-ring` and turned a focused invalid field's
    // ring into its resting halo, and `data-checked:ring-foreground` hid the
    // checked swatch's focus; an invalid control now marks itself with its
    // border, a checked swatch with its outline. In `packages/ui`, a class
    // list that draws focus sets no ring under another state; `apps/web`,
    // whose lists reach those controls through `className`, sets none at all.
    const taken = [
      ...sourceFiles(WEB_ROOT).flatMap((file) =>
        stateRings(readFileSync(file, "utf8")).map(
          (ring) => `${repositoryPath(file)}: ${ring}`
        )
      ),
      ...sourceFiles(UI_SRC).flatMap((file) =>
        classLists(file, readFileSync(file, "utf8"))
          .filter((list) => focusMarks(list).length > 0)
          .flatMap(stateRings)
          .map((ring) => `${repositoryPath(file)}: ${ring}`)
      ),
    ].sort()
    expect(taken).toEqual([])
  })

  it("find a ring another state sets beside focus when one appears", () => {
    const lists = classLists(
      "fixture.tsx",
      `const item = cva("outline-none focus-visible:ring-2 focus-visible:ring-ring", {
        variants: {
          variant: { swatch: "data-checked:ring-2 data-checked:ring-foreground" },
        },
      })
      const field = cn("focus-visible:border-ring focus-visible:ring-1 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:focus-visible:ring-2")
      const option = "focus:inset-ring-ring data-[selected=true]:inset-ring data-highlighted:inset-ring-ring hover:ring-ring/30"
      const frame = <div className="ring-1 ring-foreground/10 group-data-[variant=floating]:ring-1" />`
    )
    expect(lists).toHaveLength(4)
    expect(
      lists.filter((list) => focusMarks(list).length > 0).flatMap(stateRings)
    ).toEqual([
      "data-checked:ring-2",
      "data-checked:ring-foreground",
      "aria-invalid:ring-destructive/20",
      "dark:aria-invalid:ring-destructive/40",
      "hover:ring-ring/30",
    ])
  })

  it("draw a ring in every focus that draws a border, the mark an invalid control keeps", () => {
    // An invalid control's `aria-invalid:border-destructive` sorts after
    // `focus-visible:border-ring` and keeps its border red while it has
    // focus, so the focus that doubles a field's border draws its ring as
    // well: a text field's and the select's `ring-2` then, past the red.
    const borderOnly = [...sourceFiles(WEB_ROOT), ...sourceFiles(UI_SRC)]
      .flatMap((file) =>
        classLists(file, readFileSync(file, "utf8"))
          .filter(borderOnlyFocus)
          .map((list) => `${repositoryPath(file)}: ${list.slice(0, 60)}…`)
      )
      .sort()
    expect(borderOnly).toEqual([])
    expect(
      [
        "focus-visible:border-ring",
        "group-focus-within/row:border-primary",
        "focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring",
        "focus-within:border-ring focus-within:ring-1",
        "aria-invalid:border-destructive hover:ring-1",
      ].map(borderOnlyFocus)
    ).toEqual([true, true, false, false, false])
  })

  it("draw a control's outline in `input` at full strength, the pair contrast.ts measures", () => {
    // Scope 10 § Accessibility: `--input` holds 3:1 on every surface a
    // control sits on (SC 1.4.11); faded, the switch's dark track fell to
    // about 2.6:1, so the outline is the token itself in both themes. An
    // invalid control's outline is `destructive`, whole in both themes too,
    // since it is then the one line that shows where the control is.
    const faded = [...sourceFiles(WEB_ROOT), ...sourceFiles(UI_SRC)]
      .flatMap((file) =>
        fadedOutlines(readFileSync(file, "utf8")).map(
          (outline) =>
            `${file.replace(WEB_ROOT, "apps/web/").replace(UI_SRC, "packages/ui/src/")}: ${outline}`
        )
      )
      .sort()
    expect(faded).toEqual([])
    expect(
      fadedOutlines(
        'cn("border-input/50 dark:data-unchecked:bg-input/80 dark:bg-input/30 border-input data-unchecked:bg-input disabled:bg-input/50 aria-invalid:border-destructive dark:aria-invalid:border-destructive/50 aria-invalid:bg-destructive/10 data-[invalid=true]:outline-destructive/40 group-aria-invalid/field:border-b-destructive/60 has-[[aria-invalid=true]]:border-destructive/30 user-invalid:ring-destructive/20 aria-[invalid=true]:border-destructive data-invalid:border-destructive")'
      )
    ).toEqual([
      "border-input/50",
      "dark:data-unchecked:bg-input/80",
      "dark:aria-invalid:border-destructive/50",
      "data-[invalid=true]:outline-destructive/40",
      "group-aria-invalid/field:border-b-destructive/60",
      "has-[[aria-invalid=true]]:border-destructive/30",
      "user-invalid:ring-destructive/20",
    ])
  })

  it("draw a control's outline in `destructive` at full strength, whatever marks it invalid", () => {
    // Scope 10 § Accessibility, the invalid state: in dark an outline at
    // `destructive/50` fell to about 2.5:1 on the page, under SC 1.4.11's
    // 3:1, while it was the field's only boundary. A control marked invalid
    // by a prop, not `aria-invalid`, draws the same whole token.
    const faded = [...sourceFiles(WEB_ROOT), ...sourceFiles(UI_SRC)]
      .flatMap((file) =>
        classLists(file, readFileSync(file, "utf8"))
          .flatMap(fadedDestructiveOutlines)
          .map((outline) => `${repositoryPath(file)}: ${outline}`)
      )
      .sort()
    expect(faded).toEqual([])
    const lists = classLists(
      "fixture.tsx",
      `const field = cn("border border-input focus-visible:ring-2 focus-visible:ring-ring", invalid && "border-destructive/40 dark:border-destructive/50")
      const chip = cn("rounded-md border bg-muted", invalid && "border-destructive/40 text-destructive")
      const panel = "rounded-lg border border-destructive/30 bg-destructive/10"
      const button = cn("focus-visible:border-destructive focus-visible:ring-destructive bg-destructive/10 hover:bg-destructive/15")`
    )
    expect(lists).toHaveLength(4)
    expect(lists.flatMap(fadedDestructiveOutlines)).toEqual([
      "border-destructive/40",
      "dark:border-destructive/50",
    ])
  })

  it("leave the browser's own focus outline at full strength", () => {
    // `globals.css` colours every outline a control does not replace; a
    // fraction there would fade each one below the ring's measured 3:1.
    expect(GLOBALS_CSS).toMatch(/@apply [^;]*\boutline-ring;/)
    expect(GLOBALS_CSS).not.toMatch(/\boutline-ring\/\d+/)
  })

  it("draw a filled control's focus ring apart from its fill", () => {
    // A button, checkbox, switch or radio filled in ink or in the brand
    // draws the ring past a gap of `background`, so the ring meets the page,
    // not the fill: the ring is the brand, and on a brand fill it would have
    // no edge to show on.
    const FILL =
      /(?<![\w:/-])(?:data-checked:)?bg-(?:primary|highlight)(?![\w/-])/
    const touching = Object.entries(GALLERY_COMPONENTS)
      .filter(([, { interactive }]) => interactive)
      .map(([name]) => name)
      .filter((name) => {
        const source = readFileSync(`${UI_SRC}components/${name}.tsx`, "utf8")
        return (
          FILL.test(source) &&
          !source.includes(
            "focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          )
        )
      })
    expect(touching).toEqual([])
  })

  it("have unique section ids", () => {
    const ids = GALLERY_SECTIONS.map(({ id }) => id)
    expect(ids.length).toBe(new Set(ids).size)
  })

  it("paint the brand only in a variant a caller asks for, the screen's one highlight", () => {
    // The brand is each screen's single loudest action (globals.css), so no
    // primitive draws it unasked: Button's `highlight` and `cta-highlight`
    // and Badge's `highlight` are the only classes in packages/ui that paint
    // it, and a screen opting into one is what `app/screens.test.ts` counts.
    const unasked = componentFiles.flatMap((name) =>
      unaskedBrand(
        `${name}.tsx`,
        readFileSync(`${UI_SRC}components/${name}.tsx`, "utf8")
      ).map((found) => `packages/ui/src/components/${name}.tsx: ${found}`)
    )
    expect(unasked).toEqual([])
    expect(
      unaskedBrand(
        "probe.tsx",
        `const button = cva("bg-primary", {
          variants: {
            variant: {
              highlight: "bg-highlight text-highlight-foreground hover:bg-highlight/90",
              ghost: "hover:bg-highlight/10",
            },
          },
        })
        const chip = <span className="text-highlight">New</span>`
      )
    ).toEqual(["hover:bg-highlight/10", "text-highlight"])
  })
})

describe("the gallery's tokens", () => {
  it("name every colour the @theme block exposes", () => {
    const exposed = [...themeBlock().matchAll(/--color-([\w-]+):/g)].map(
      (match) => match[1]!
    )
    expect(exposed.sort()).toEqual([...COLOR_TOKENS].sort())
  })

  it("name every other @theme value: faces, label size, tracking, radius", () => {
    const declared = [...themeBlock().matchAll(/--([\w-]+):/g)]
      .map((match) => match[1]!)
      .filter((name) => !name.startsWith("color-"))
    const shown: string[] = [
      ...THEME_VALUES.fonts,
      ...THEME_VALUES.text,
      ...THEME_VALUES.radius,
    ].map(({ token }) => token)
    expect(declared.filter((name) => !shown.includes(name))).toEqual([])
    expect(shown).toContain("radius")
  })

  it("are the only colours a class in apps/web or packages/ui names", () => {
    // Scope 10's Design acceptance: a screen uses only tokens the gallery
    // shows. Every colour token is listed above, so a class may name nothing
    // else — not Tailwind's own palette, not a literal. A colour that is data
    // is an inline style, not a class.
    const offenders = [...sourceFiles(WEB_ROOT), ...sourceFiles(UI_SRC)]
      .flatMap((file) => {
        const source = readFileSync(file, "utf8")
        return [
          ...source.matchAll(PALETTE_CLASS),
          ...source.matchAll(LITERAL_COLOUR_CLASS),
        ].map(
          ([match]) =>
            `${file.replace(WEB_ROOT, "apps/web/").replace(UI_SRC, "packages/ui/src/")}: ${match}`
        )
      })
      .sort()
    expect(offenders).toEqual([])
  })

  it("are the only colours apps/web and packages/ui name outside a class too", () => {
    // Scope 10's Design acceptance, past class names: no hex, rgb() or
    // hsl() in a string, a style or a prop, and no colour keyword in an
    // inline style. A colour that is data comes from the API and sits in a
    // fixture only as data; the brand's two possible text colours are
    // contrast.ts's, and only there.
    const offenders = [...sourceFiles(WEB_ROOT), ...sourceFiles(UI_SRC)]
      .filter((file) => !isDataFixture(file))
      .flatMap((file) =>
        literalColours(file)
          .filter(
            (found) =>
              !isReadableForeground(file, found.slice(found.indexOf(": ") + 2))
          )
          .map(
            (found) =>
              `${file.replace(WEB_ROOT, "apps/web/").replace(UI_SRC, "packages/ui/src/")}:${found}`
          )
      )
      .sort()
    expect(offenders).toEqual([])
    expect(
      isReadableForeground("apps/web/app/design-system/contrast.ts", "#ffffff")
    ).toBe(true)
    expect(
      isReadableForeground("apps/web/app/design-system/contrast.ts", "#01764a")
    ).toBe(false)
    expect(
      isReadableForeground("apps/web/components/hero.tsx", "#ffffff")
    ).toBe(false)
  })

  it("catch a colour outside a class when it appears", () => {
    // Outside the source tree, which other suites walk while this runs.
    const probe = join(tmpdir(), `acme-colour-probe-${process.pid}.tsx`)
    const code = `export const Dot = () => (
  <span style={{ color: "red", backgroundColor: "var(--primary)", borderColor: \`#0a0a0a\` }} data-fill="rgb(1 2 3)">
    {"#fff"} {"pull request #412"} {"color-mix(in oklab, var(--x) 10%, transparent)"}
  </span>
)`
    writeFileSync(probe, code)
    try {
      expect(
        literalColours(probe).map((found) => found.split(": ")[1])
      ).toEqual(["red", "#0a0a0a", "rgb(1 2 3)", "#fff"])
    } finally {
      rmSync(probe)
    }
  })

  it("leave type, faces and corners to the tokens in apps/web", () => {
    const offenders = sourceFiles(WEB_ROOT)
      .flatMap((file) =>
        [...readFileSync(file, "utf8").matchAll(ARBITRARY_TYPE_OR_CORNER)].map(
          ([match]) => `${file.replace(WEB_ROOT, "apps/web/")}: ${match}`
        )
      )
      .sort()
    expect(offenders).toEqual([])
    expect(
      [
        ..."text-[13px] md:font-[500] leading-[1.1] rounded-t-[6px] text-[#fff] max-w-[40rem] rounded-lg".matchAll(
          ARBITRARY_TYPE_OR_CORNER
        ),
      ].map(([match]) => match)
    ).toEqual([
      "text-[13px]",
      "md:font-[500]",
      "leading-[1.1]",
      "rounded-t-[6px]",
    ])
  })

  it("catch Tailwind's palette and a literal colour when they appear", () => {
    const sample =
      'cn("bg-overlay/30 hover:bg-black/30 dark:text-red-500 border-x-zinc-200 fill-[#01935c] bg-[rgb(0,0,0)] text-destructive bg-[color-mix(in_oklab,var(--secondary),var(--foreground)_6%)] to-transparent")'
    expect(
      [
        ...sample.matchAll(PALETTE_CLASS),
        ...sample.matchAll(LITERAL_COLOUR_CLASS),
      ].map(([match]) => match)
    ).toEqual([
      "bg-black/30",
      "text-red-500",
      "border-x-zinc-200",
      "fill-[#01935c]",
      "bg-[rgb(0,0,0)]",
    ])
  })

  it("show every utility globals.css defines", () => {
    const utilities = [...GLOBALS_CSS.matchAll(/@utility ([\w-]+)/g)].map(
      (match) => match[1]!
    )
    const shown = [
      ...TYPE_SCALE.map(({ utility }) => utility),
      ...SURFACE_UTILITIES.map(({ utility }) => utility),
    ]
    expect(utilities.sort()).toEqual(shown.sort())
  })
})
