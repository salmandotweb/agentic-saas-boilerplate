import type { Theme as ThemePreference } from "@acme/shared/constants/enums"

/**
 * The colour pairs the design system puts together, and the WCAG 2.2 AA
 * contrast each must reach in both themes (scope 10 § Accessibility: every
 * token pair in the gallery, each status colour on every surface it appears
 * on, and the brand on its own foreground). `contrast.test.ts` checks every
 * pair against the light and the dark values in `globals.css`; the gallery's
 * Contrast section measures the same pairs in the theme on screen.
 *
 * A pair is text on a surface (4.5:1, SC 1.4.3) or a mark that carries
 * state without text beside it, or that alone shows where a control is — a
 * focus ring, the inset ring on a highlighted menu item, a text field's
 * outline (3:1, SC 1.4.11). Every focus mark is drawn at full strength, never
 * faded, so the pair is the token itself (`gallery.test.ts`); a control
 * filled in the ring's colour draws it offset by a gap of `background`. A
 * tinted chip — a status badge, the plan-limit notice — is its colour at a
 * few percent over the surface under it, and a button's hover is a deeper
 * tint, or its fill at /90, so the pair names both.
 *
 * The brand is `pnpm init:project`'s to set, so the pairs that are the brand
 * — `highlight`, `ring`, `sidebar-ring` — are measured against whatever it
 * wrote: a brand too pale for its focus ring fails here, not in review.
 *
 * Everything below is plain maths over the stylesheet's text, with no DOM
 * and nothing imported at run time, so a script can run it straight after a
 * clone, before any package is built: `contrastFailures(readThemes(css))`.
 */

/** The two a colour is drawn in: `THEME` without `system`, which picks one. */
export type Theme = Exclude<ThemePreference, "system">

/** The block of `globals.css` that declares each theme's colours. */
export const THEME_BLOCKS: Readonly<Record<Theme, string>> = {
  light: ":root",
  dark: ".dark",
}

export const THEMES = Object.keys(THEME_BLOCKS) as readonly Theme[]

export type ContrastKind = "text" | "non-text"

/** WCAG 2.2 AA: 4.5:1 for body text, 3:1 for a UI mark or a state. */
export const AA_MINIMUM: Readonly<Record<ContrastKind, number>> = {
  text: 4.5,
  "non-text": 3,
}

export type ContrastPair = {
  /** The token drawn on top: text, a dot, a ring. */
  fg: string
  /** Its opacity where it is drawn faded, as `text-x/80`. */
  fgAlpha?: number
  /** The opaque surface underneath. */
  bg: string
  /** A tint laid over `bg` first, as a badge's `bg-x/10`, per theme. */
  tint?: { token: string; alpha: Readonly<Record<Theme, number>> }
  kind: ContrastKind
  /** Where the product draws it. */
  where: string
}

/** Every surface a status chip is drawn on. */
const CHIP_SURFACES = ["background", "card", "popover", "muted", "sidebar"]

function onEach(
  fg: string,
  surfaces: readonly string[],
  where: string,
  kind: ContrastKind = "text"
): ContrastPair[] {
  return surfaces.map((bg) => ({ fg, bg, kind, where }))
}

/** A colour's own text on its own tint, over each surface. */
function tinted(
  token: string,
  alpha: Readonly<Record<Theme, number>>,
  surfaces: readonly string[],
  where: string
): ContrastPair[] {
  return surfaces.map((bg) => ({
    fg: token,
    bg,
    tint: { token, alpha },
    kind: "text",
    where,
  }))
}

/** `bg-x/10` in both themes: avatar initials, the plan-limit notice. */
const TEN: Readonly<Record<Theme, number>> = { light: 0.1, dark: 0.1 }
/** `bg-x/10 dark:bg-x/15`: success, warning and info badges. */
const TEN_FIFTEEN: Readonly<Record<Theme, number>> = { light: 0.1, dark: 0.15 }
/** `bg-x/10 dark:bg-x/20`: the destructive badge and alert box. */
const TEN_TWENTY: Readonly<Record<Theme, number>> = { light: 0.1, dark: 0.2 }
const FIFTEEN: Readonly<Record<Theme, number>> = { light: 0.15, dark: 0.15 }
/** `hover:bg-x/15 dark:hover:bg-x/20`: the destructive button, hovered. */
const FIFTEEN_TWENTY: Readonly<Record<Theme, number>> = {
  light: 0.15,
  dark: 0.2,
}
/** `hover:bg-x/90`: a filled button, hovered, over what it sits on. */
const NINETY: Readonly<Record<Theme, number>> = { light: 0.9, dark: 0.9 }

/** Where a button sits: a page, a card or settings section, a dialog. */
const BUTTON_SURFACES = ["background", "card", "popover"]

/** A filled button's label on its fill at /90, over each place it sits. */
function tintedFill(token: string, where: string): ContrastPair[] {
  return BUTTON_SURFACES.map((bg) => ({
    fg: `${token}-foreground`,
    bg,
    tint: { token, alpha: NINETY },
    kind: "text",
    where,
  }))
}

export const CONTRAST_PAIRS: readonly ContrastPair[] = [
  // Every surface with the text colour it carries.
  ...[
    ["foreground", "background"],
    ["card-foreground", "card"],
    ["popover-foreground", "popover"],
    ["secondary-foreground", "secondary"],
    ["muted-foreground", "muted"],
    ["accent-foreground", "accent"],
    ["primary-foreground", "primary"],
    ["highlight-foreground", "highlight"],
    ["destructive-foreground", "destructive"],
    ["success-foreground", "success"],
    ["warning-foreground", "warning"],
    ["info-foreground", "info"],
    ["sidebar-foreground", "sidebar"],
    ["sidebar-primary-foreground", "sidebar-primary"],
    ["sidebar-accent-foreground", "sidebar-accent"],
  ].map(([fg, bg]): ContrastPair => ({
    fg: fg!,
    bg: bg!,
    kind: "text",
    where: "The surface and the text it carries",
  })),
  // The two values `init:project` writes, whatever it wrote: the text colour
  // `readableForeground` picked, on the brand.
  {
    fg: "brand-foreground",
    bg: "brand",
    kind: "text",
    where: "The brand and its foreground, as init:project writes them",
  },
  {
    fg: "background",
    bg: "foreground",
    kind: "text",
    where: "Tooltip",
  },
  // A filled button, hovered: its fill at /90 over what it sits on, which
  // pulls the fill toward the page and its label with it.
  ...tintedFill(
    "primary",
    "A filled button, hovered: Save changes, the cta pair"
  ),
  ...tintedFill(
    "highlight",
    "The highlight button, hovered: New project, the hero's CTA"
  ),

  // Secondary copy, labels and table heads, wherever they sit.
  ...onEach(
    "muted-foreground",
    ["background", "card", "popover", "sidebar", "sidebar-accent"],
    "Secondary copy, labels, table heads; the rail's role under a name"
  ),
  // Ink as text.
  ...onEach(
    "primary",
    ["background", "card", "popover", "muted", "accent"],
    "Links, the active tab, the eyebrow badge, the onboarding card's next step"
  ),
  {
    fg: "sidebar-primary",
    bg: "sidebar-accent",
    kind: "text",
    where: "The rail's active item",
  },
  // Red as text — and, on the same surfaces, an invalid control's outline,
  // the one line that shows where the control is while it is invalid, so
  // held to text's 4.5:1 rather than a mark's 3:1.
  ...onEach(
    "destructive",
    ["background", "card", "popover", "sidebar"],
    "Field errors, the danger zone's title, a failed read; an invalid control's outline"
  ),
  ...["success", "warning", "info"].flatMap((token) =>
    onEach(token, ["background", "card", "popover"], "Status text")
  ),
  ...[
    "code-comment",
    "code-keyword",
    "code-string",
    "code-function",
    "code-number",
    "code-property",
    "code-operator",
    "code-punctuation",
  ].flatMap((token) => onEach(token, ["muted", "card"], "Code")),
  // Faded rail text: inactive items and the group label.
  {
    fg: "sidebar-foreground",
    fgAlpha: 0.8,
    bg: "sidebar",
    kind: "text",
    where: "The rail's inactive items",
  },
  {
    fg: "sidebar-foreground",
    fgAlpha: 0.6,
    bg: "sidebar",
    kind: "text",
    where: "The rail's group labels and icon buttons",
  },

  // Tinted chips: the colour's text on its own tint, on every surface.
  ...tinted(
    "destructive",
    TEN_TWENTY,
    CHIP_SURFACES,
    "Destructive badge, FormFailure, DangerConfirm's failure, a destructive menu item"
  ),
  ...tinted(
    "destructive",
    TEN_FIFTEEN,
    BUTTON_SURFACES,
    "The destructive button: DangerZone rows, DangerConfirm"
  ),
  ...tinted(
    "destructive",
    FIFTEEN_TWENTY,
    BUTTON_SURFACES,
    "The destructive button, hovered"
  ),
  ...["success", "warning", "info"].flatMap((token) =>
    tinted(
      token,
      TEN_FIFTEEN,
      CHIP_SURFACES,
      "Status badge, StatDelta, an expired invitation"
    )
  ),
  ...tinted(
    "primary",
    TEN,
    ["background", "card", "sidebar"],
    "Avatar initials"
  ),
  ...tinted(
    "primary",
    FIFTEEN,
    ["background", "card"],
    "The eyebrow badge in the dark theme"
  ),
  // The outlined CTA, hovered: `hover:bg-muted` in light, and in dark an ink
  // tint over the card it sits on (the onboarding card's steps).
  ...onEach("foreground", ["muted"], "cta-outline, hovered, in light"),
  {
    fg: "foreground",
    bg: "card",
    tint: { token: "primary", alpha: { light: 0, dark: 0.1 } },
    kind: "text",
    where: "cta-outline, hovered, in dark: the onboarding card's steps",
  },
  // Plain copy on the plan-limit notice's amber tint.
  ...["foreground", "muted-foreground"].flatMap((fg) =>
    ["card", "popover"].map((bg): ContrastPair => ({
      fg,
      bg,
      tint: { token: "warning", alpha: TEN },
      kind: "text",
      where: "PlanLimitNotice",
    }))
  ),
  // The same tint on the public site's page: a legal page's draft notice.
  {
    fg: "foreground",
    bg: "background",
    tint: { token: "warning", alpha: TEN },
    kind: "text",
    where: "LegalPage's draft notice",
  },

  // Marks that carry a state with no text beside them.
  ...onEach(
    "ring",
    ["background", "card", "popover"],
    "The focus ring and border every control draws, the filled button's offset past a gap of background",
    "non-text"
  ),
  {
    fg: "ring",
    bg: "muted",
    kind: "non-text",
    where: "A pill tab's focus ring, on the muted track",
  },
  // The one outline a text field, a select, a checkbox, a radio or a
  // switch's empty track has: what shows where the control is.
  ...onEach(
    "input",
    ["background", "card", "popover"],
    "A control's outline: text fields, selects, checkboxes, radios, the switch's empty track",
    "non-text"
  ),
  // A field's value and placeholder on its fill: none in light, `border` at
  // /30 in dark, deepened to /40 under a hovered select. The fill is the
  // hairline's colour, not the outline's: `input` is the 3:1 outline, and
  // a fill in it would turn every field, disabled one and outline button
  // into a grey slab.
  ...[
    { alpha: { light: 0, dark: 0.3 }, where: "A text field's or select's" },
    { alpha: { light: 0, dark: 0.4 }, where: "A hovered select's" },
  ].flatMap(({ alpha, where }) =>
    ["foreground", "muted-foreground"].flatMap((fg) =>
      BUTTON_SURFACES.map((bg): ContrastPair => ({
        fg,
        bg,
        tint: { token: "border", alpha },
        kind: "text",
        where: `${where} value and placeholder on its dark fill`,
      }))
    )
  ),
  // An invalid text field's or select's outline is `destructive` whole in
  // both themes (`field-focus.test.tsx`), and in dark it bounds the field's
  // own fill as well as the surface outside it (SC 1.4.11: against each
  // colour it sits beside).
  ...BUTTON_SURFACES.map((bg): ContrastPair => ({
    fg: "destructive",
    bg,
    tint: { token: "border", alpha: { light: 0, dark: 0.3 } },
    kind: "non-text",
    where: "An invalid text field's or select's outline, against its fill",
  })),
  {
    fg: "ring",
    bg: "accent",
    kind: "non-text",
    where:
      "The inset ring on a highlighted menu, select or command item, the only focus cue there",
  },
  ...onEach(
    "sidebar-ring",
    ["sidebar", "sidebar-accent"],
    "The rail's focus ring",
    "non-text"
  ),
]

/**
 * Tokens the gallery shows but pairs with nothing, and why: a hairline is
 * not text and not a state, and a chart series is read from its table.
 */
export const UNPAIRED_TOKENS: Readonly<Record<string, string>> = {
  overlay:
    "The scrim under a dialog or sheet, at /30; the dialog draws its own surface and text",
  "sidebar-border": "A hairline on the rail",
  "chart-1":
    "The brand as a series fill; every chart has a table equivalent (scope 08)",
  "chart-2": "A series fill; every chart has a table equivalent (scope 08)",
  "chart-3": "A series fill; every chart has a table equivalent (scope 08)",
  "chart-4": "A series fill; every chart has a table equivalent (scope 08)",
  "chart-5": "A series fill; every chart has a table equivalent (scope 08)",
}

export type Rgb = readonly [number, number, number]
export type ThemeTokens = Readonly<Record<string, Rgb>>

/** `#rrggbb` or `#rgb` into 0–255 channels; null for anything else. */
export function parseHex(value: string): Rgb | null {
  const hex = value.trim().replace(/^#/, "")
  const full =
    hex.length === 3
      ? hex
          .split("")
          .map((digit) => digit + digit)
          .join("")
      : hex
  if (!/^[0-9a-f]{6}$/i.test(full)) return null
  return [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16)) as [
    number,
    number,
    number,
  ]
}

function linear(channel: number): number {
  const c = channel / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

/** WCAG relative luminance. */
export function relativeLuminance([r, g, b]: Rgb): number {
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

/** WCAG contrast ratio, 1 to 21, whichever way round. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort(
    (x, y) => y - x
  ) as [number, number]
  return (light + 0.05) / (dark + 0.05)
}

/** `top` at `alpha` over the opaque `bottom`, as the browser composites it. */
export function composite(top: Rgb, alpha: number, bottom: Rgb): Rgb {
  return top.map(
    (channel, index) => channel * alpha + bottom[index]! * (1 - alpha)
  ) as unknown as Rgb
}

/**
 * The two colours a brand's text can be: white, and the near-black ink of
 * `--foreground`. The only colour values written outside `globals.css`,
 * since `init:project` writes whichever is picked back into it.
 */
export const READABLE_FOREGROUNDS = {
  white: "#ffffff",
  ink: "#0a0a0a",
} as const

export type ReadableForeground =
  (typeof READABLE_FOREGROUNDS)[keyof typeof READABLE_FOREGROUNDS]

/**
 * The text colour for a brand: white or near-black, whichever reaches text's
 * 4.5:1 on it. No brand lets both, and only a narrow band of middle tones
 * lets neither; there it is the better of the two, and the brand's own pair
 * in `CONTRAST_PAIRS` still fails, so a tone that cannot carry text is caught
 * rather than shipped. `pnpm init:project` writes the answer as
 * `--brand-foreground` beside each theme's `--brand`. Plain maths with no
 * DOM, so a script can run it; a value that is not `#rrggbb` or `#rgb`
 * throws, since there is no brand to read.
 */
export function readableForeground(brandHex: string): ReadableForeground {
  const brand = parseHex(brandHex)
  if (!brand) throw new Error(`Not a #rrggbb or #rgb colour: "${brandHex}"`)
  const { white, ink } = READABLE_FOREGROUNDS
  const onWhite = contrastRatio(parseHex(white)!, brand)
  const onInk = contrastRatio(parseHex(ink)!, brand)
  if (onWhite >= AA_MINIMUM.text) return white
  if (onInk >= AA_MINIMUM.text) return ink
  return onWhite >= onInk ? white : ink
}

/** The ratio a pair reaches with one theme's values; null if one is missing. */
export function pairRatio(
  pair: ContrastPair,
  tokens: ThemeTokens,
  theme: Theme
): number | null {
  const fg = tokens[pair.fg]
  const surface = tokens[pair.bg]
  const tint = pair.tint ? tokens[pair.tint.token] : undefined
  if (!fg || !surface || (pair.tint && !tint)) return null
  const bg =
    pair.tint && tint
      ? composite(tint, pair.tint.alpha[theme], surface)
      : surface
  const top = pair.fgAlpha === undefined ? fg : composite(fg, pair.fgAlpha, bg)
  return contrastRatio(top, bg)
}

/**
 * Every pair that falls short of its minimum in either theme, named with the
 * ratio it reached: empty when the stylesheet passes. `contrast.test.ts`
 * holds `globals.css` to it, and `init:project` can step a brand's shade
 * until it holds.
 */
export function contrastFailures(
  themes: Readonly<Record<Theme, ThemeTokens>>
): string[] {
  return THEMES.flatMap((theme) =>
    CONTRAST_PAIRS.flatMap((pair) => {
      const ratio = pairRatio(pair, themes[theme], theme)
      const label = `${theme}: ${pairLabel(pair, theme)}`
      if (ratio === null) return [`${label}: missing token`]
      const minimum = AA_MINIMUM[pair.kind]
      // Rounded by hand: a message for a test or a script, not a figure on
      // screen, and `@acme/ui/lib/format` would be an import to build first.
      const reached = Math.round(ratio * 100) / 100
      return ratio >= minimum
        ? []
        : [`${label} (${pair.where}): ${reached} < ${minimum}`]
    })
  )
}

/** A pair's name, as the gallery and a failing test print it. */
export function pairLabel(pair: ContrastPair, theme?: Theme): string {
  const fg =
    pair.fgAlpha === undefined ? pair.fg : `${pair.fg}/${pair.fgAlpha * 100}`
  const tint = pair.tint
    ? ` + ${pair.tint.token}/${
        theme
          ? pair.tint.alpha[theme] * 100
          : [...new Set(THEMES.map((t) => pair.tint!.alpha[t] * 100))].join("|")
      }`
    : ""
  return `${fg} on ${pair.bg}${tint}`
}

/**
 * The colour tokens `globals.css` defines for each theme: `:root` is light,
 * and `.dark` redefines every one of them (architecture 05 § Theming). A
 * token written as `var(--brand)` is followed to the value it names in the
 * same theme, as the browser resolves it.
 */
export function readThemes(css: string): Record<Theme, ThemeTokens> {
  const light = readDeclarations(css, THEME_BLOCKS.light)
  return {
    light: colours(light),
    dark: colours({ ...light, ...readDeclarations(css, THEME_BLOCKS.dark) }),
  }
}

/**
 * Every custom property a top-level block declares, by name, as written:
 * `{ brand: "#4f46e5", ring: "var(--brand)" }`.
 */
export function readDeclarations(
  css: string,
  selector: string
): Record<string, string> {
  const start = css.search(
    new RegExp(`^${selector.replace(".", "\\.")} \\{`, "m")
  )
  if (start === -1) return {}
  const body = css.slice(start, css.indexOf("}", start))
  const values: Record<string, string> = {}
  for (const match of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) {
    values[match[1]!] = match[2]!.trim()
  }
  return values
}

/** The declarations that are colours, each `var()` followed to its value. */
function colours(values: Readonly<Record<string, string>>): ThemeTokens {
  const tokens: Record<string, Rgb> = {}
  for (const name of Object.keys(values)) {
    const rgb = colourOf(name, values, new Set())
    if (rgb) tokens[name] = rgb
  }
  return tokens
}

function colourOf(
  name: string,
  values: Readonly<Record<string, string>>,
  seen: ReadonlySet<string>
): Rgb | null {
  const value = values[name]
  if (value === undefined || seen.has(name)) return null
  const reference = /^var\(--([\w-]+)\)$/.exec(value)
  return reference
    ? colourOf(reference[1]!, values, new Set([...seen, name]))
    : parseHex(value)
}
