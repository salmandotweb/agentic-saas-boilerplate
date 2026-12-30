/**
 * Every token `packages/ui/src/styles/globals.css` defines, as the gallery
 * shows it. The class names are written out in full because Tailwind only
 * generates a class it can read in the source: a swatch built as
 * `bg-${token}` would render nothing. `gallery.test.ts` and
 * `contrast.test.ts` hold this file to the stylesheet, so a token added
 * there and not here fails CI.
 */

/** A colour token and, when it has one, the token written on top of it. */
export type TokenSwatch = {
  token: string
  /** The swatch's fill: `bg-<token>`, spelled out. */
  className: string
  /** What the product uses it for, in a few words. */
  role: string
  /** The `-foreground` token that pairs with it: `text-<token>`, spelled out. */
  foreground?: { token: string; className: string }
}

export type TokenGroup = {
  id: string
  title: string
  description: string
  tokens: readonly TokenSwatch[]
}

/**
 * The brand: the two values `pnpm init:project` writes into each theme's
 * BRAND block. They are inputs, not utilities — `globals.css` exposes no
 * `bg-brand` — so a screen reaches the brand only through a token in
 * `BRAND_ROLES`, and the gallery draws these from their variables.
 */
export const BRAND_INPUTS = [
  { token: "brand", role: "The project's colour" },
  {
    token: "brand-foreground",
    role: "Text on it: white or near-black, whichever reads",
  },
] as const

/**
 * Each token that is the brand, and the input it takes: the only places the
 * brand reaches a screen. `contrast.test.ts` holds both themes to this list.
 */
export const BRAND_ROLES: Readonly<
  Record<string, (typeof BRAND_INPUTS)[number]["token"]>
> = {
  highlight: "brand",
  "highlight-foreground": "brand-foreground",
  ring: "brand",
  "sidebar-ring": "brand",
  "chart-1": "brand",
}

export const TOKEN_GROUPS = [
  {
    id: "surfaces",
    title: "Surfaces and text",
    description:
      "One neutral scale. Each surface carries the text colour drawn on it; muted is the secondary copy on every surface, not only on muted.",
    tokens: [
      {
        token: "background",
        className: "bg-background",
        role: "Page",
        foreground: { token: "foreground", className: "text-foreground" },
      },
      {
        token: "card",
        className: "bg-card",
        role: "Cards, panels, settings sections",
        foreground: {
          token: "card-foreground",
          className: "text-card-foreground",
        },
      },
      {
        token: "popover",
        className: "bg-popover",
        role: "Dialogs, menus, sheets, toasts",
        foreground: {
          token: "popover-foreground",
          className: "text-popover-foreground",
        },
      },
      {
        token: "secondary",
        className: "bg-secondary",
        role: "Secondary button",
        foreground: {
          token: "secondary-foreground",
          className: "text-secondary-foreground",
        },
      },
      {
        token: "muted",
        className: "bg-muted",
        role: "Code blocks, skeletons, mono chips",
        foreground: {
          token: "muted-foreground",
          className: "text-muted-foreground",
        },
      },
      {
        token: "accent",
        className: "bg-accent",
        role: "Highlighted menu item (with a ring), eyebrow",
        foreground: {
          token: "accent-foreground",
          className: "text-accent-foreground",
        },
      },
      {
        token: "overlay",
        className: "bg-overlay",
        role: "The scrim under a dialog or sheet, at /30",
      },
    ],
  },
  {
    id: "action",
    title: "Action",
    description:
      "Primary is ink: buttons, links, tabs and checked controls are neutral. Highlight is the brand, and has one job: the loudest action on a screen, once. Focus is the brand too, so it is always visible.",
    tokens: [
      {
        token: "primary",
        className: "bg-primary",
        role: "Ink: buttons, links, active states",
        foreground: {
          token: "primary-foreground",
          className: "text-primary-foreground",
        },
      },
      {
        token: "highlight",
        className: "bg-highlight",
        role: "The brand, once a screen: New project",
        foreground: {
          token: "highlight-foreground",
          className: "text-highlight-foreground",
        },
      },
      { token: "ring", className: "bg-ring", role: "Focus, in the brand" },
    ],
  },
  {
    id: "status",
    title: "Status",
    description:
      "Their own hues, never the brand, so a red brand never reads as an error. Shown as a tint behind their own colour, never as a fill.",
    tokens: [
      {
        token: "destructive",
        className: "bg-destructive",
        role: "Errors, danger zone",
        foreground: {
          token: "destructive-foreground",
          className: "text-destructive-foreground",
        },
      },
      {
        token: "success",
        className: "bg-success",
        role: "Done, saved",
        foreground: {
          token: "success-foreground",
          className: "text-success-foreground",
        },
      },
      {
        token: "warning",
        className: "bg-warning",
        role: "Plan limits, expiring, cautions",
        foreground: {
          token: "warning-foreground",
          className: "text-warning-foreground",
        },
      },
      {
        token: "info",
        className: "bg-info",
        role: "Neutral notices",
        foreground: {
          token: "info-foreground",
          className: "text-info-foreground",
        },
      },
    ],
  },
  {
    id: "lines",
    title: "Lines",
    description:
      "Hairlines between regions and around controls. A control is named by its label, not by its border.",
    tokens: [
      { token: "border", className: "bg-border", role: "Borders, dividers" },
      { token: "input", className: "bg-input", role: "Control outlines" },
    ],
  },
  {
    id: "sidebar",
    title: "Rail",
    description:
      "The left rail's own surface, so it can sit a step off the page in either theme. Its active item is ink, like every active state.",
    tokens: [
      {
        token: "sidebar",
        className: "bg-sidebar",
        role: "Rail surface",
        foreground: {
          token: "sidebar-foreground",
          className: "text-sidebar-foreground",
        },
      },
      {
        token: "sidebar-primary",
        className: "bg-sidebar-primary",
        role: "Active item label",
        foreground: {
          token: "sidebar-primary-foreground",
          className: "text-sidebar-primary-foreground",
        },
      },
      {
        token: "sidebar-accent",
        className: "bg-sidebar-accent",
        role: "Hover and active row",
        foreground: {
          token: "sidebar-accent-foreground",
          className: "text-sidebar-accent-foreground",
        },
      },
      {
        token: "sidebar-border",
        className: "bg-sidebar-border",
        role: "Rail rules",
      },
      {
        token: "sidebar-ring",
        className: "bg-sidebar-ring",
        role: "Focus, in the brand",
      },
    ],
  },
  {
    id: "charts",
    title: "Charts",
    description:
      "Series fills. Chart-1 is the brand, for the series a chart is about; chart-2 to chart-5 step through the greys for the rest, the last as Other. Every chart has a table equivalent.",
    tokens: [
      { token: "chart-1", className: "bg-chart-1", role: "The brand series" },
      { token: "chart-2", className: "bg-chart-2", role: "Series" },
      { token: "chart-3", className: "bg-chart-3", role: "Series" },
      { token: "chart-4", className: "bg-chart-4", role: "Series" },
      { token: "chart-5", className: "bg-chart-5", role: "Other" },
    ],
  },
  {
    id: "code",
    title: "Code",
    description: "Syntax colours for code on the muted surface.",
    tokens: [
      {
        token: "code-comment",
        className: "bg-code-comment",
        role: "Comment",
      },
      {
        token: "code-keyword",
        className: "bg-code-keyword",
        role: "Keyword",
      },
      { token: "code-string", className: "bg-code-string", role: "String" },
      {
        token: "code-function",
        className: "bg-code-function",
        role: "Function",
      },
      { token: "code-number", className: "bg-code-number", role: "Number" },
      {
        token: "code-property",
        className: "bg-code-property",
        role: "Property",
      },
      {
        token: "code-operator",
        className: "bg-code-operator",
        role: "Operator",
      },
      {
        token: "code-punctuation",
        className: "bg-code-punctuation",
        role: "Punctuation",
      },
    ],
  },
] as const satisfies readonly TokenGroup[]

/** Every colour token the groups name, surfaces and their foregrounds both. */
export const COLOR_TOKENS: readonly string[] = TOKEN_GROUPS.flatMap((group) =>
  group.tokens.flatMap((swatch: TokenSwatch) =>
    swatch.foreground ? [swatch.token, swatch.foreground.token] : [swatch.token]
  )
)

/**
 * Every colour `globals.css` declares in a theme: the Tailwind colour tokens
 * and the brand inputs they are built from.
 */
export const THEME_COLORS: readonly string[] = [
  ...BRAND_INPUTS.map(({ token }) => token),
  ...COLOR_TOKENS,
]

/** The type scale: one class each, never five utilities composed. */
export const TYPE_SCALE = [
  {
    utility: "type-display",
    spec: "56 / 1.05 / -3.5% · 500",
    sample: "Ship the product, not the plumbing",
  },
  {
    utility: "type-h1",
    spec: "40 / 1.1 / -3% · 500",
    sample: "Welcome back, Ada",
  },
  { utility: "type-h2", spec: "28 / 1.2 / -2% · 500", sample: "Settings" },
  {
    utility: "type-h3",
    spec: "20 / 1.3 / -1% · 500",
    sample: "This page did not load",
  },
  { utility: "type-h4", spec: "16 / 1.4 · 600", sample: "Danger zone" },
  {
    utility: "type-body-lg",
    spec: "18 / 1.55",
    sample:
      "Accounts, workspaces, teams and billing, ready on day one, so you can build what makes your product yours.",
  },
  {
    utility: "type-body",
    spec: "14 / 1.6",
    sample:
      "Invite your team, choose what each person can do, and see who changed what.",
  },
  {
    utility: "type-label",
    spec: "11 mono / +8% · uppercase",
    sample: "Active projects this month",
  },
  {
    utility: "type-code",
    spec: "13 mono / 1.5",
    sample: "proj_01j9xk3m4np6q7r8s9t0v1w2x3",
  },
  { utility: "type-metric", spec: "48 / 1 / -4% · tabular", sample: "1,284" },
] as const

/** The surfaces: backgrounds that are a texture, not a colour. */
export const SURFACE_UTILITIES = [
  {
    utility: "bg-dots",
    className: "bg-dots",
    role: "Every EmptyState",
  },
  {
    utility: "bg-grid",
    className: "bg-grid",
    role: "Technical backdrops",
  },
  {
    utility: "bg-glow",
    className: "bg-glow",
    role: "The auth pages and the marketing hero, in the brand",
  },
  {
    utility: "bg-brand-gradient",
    className: "bg-brand-gradient",
    role: "A brand band on marketing surfaces",
  },
] as const

/**
 * The `@theme` values that are not colours: the faces, the label size and
 * tracking, and the corner scale, all derived from `--radius`.
 */
export const THEME_VALUES = {
  fonts: [
    {
      token: "font-sans",
      className: "font-sans",
      role: "Aspekta · titles and copy",
    },
    {
      token: "font-heading",
      className: "font-heading",
      role: "An alias of the sans, not a third face",
    },
    {
      token: "font-mono",
      className: "font-mono",
      role: "Geist Mono · labels, metrics, code",
    },
  ],
  text: [
    {
      token: "text-2xs",
      className: "text-2xs",
      role: "11px, the mono label size",
    },
    {
      token: "text-2xs--line-height",
      className: "text-2xs",
      role: "16px beside it",
    },
    {
      token: "tracking-display",
      className: "tracking-display",
      role: "-3.5%, display headings pull in",
    },
    {
      token: "tracking-label",
      className: "tracking-label",
      role: "+8%, mono labels track out",
    },
  ],
  radius: [
    {
      token: "radius",
      className: "rounded-lg",
      role: "0.125rem, every corner",
    },
    { token: "radius-sm", className: "rounded-sm", role: "× 0.6" },
    { token: "radius-md", className: "rounded-md", role: "× 0.8" },
    { token: "radius-lg", className: "rounded-lg", role: "× 1 — the radius" },
    { token: "radius-xl", className: "rounded-xl", role: "× 1.4" },
    { token: "radius-2xl", className: "rounded-2xl", role: "× 1.8" },
    { token: "radius-3xl", className: "rounded-3xl", role: "× 2.2" },
    { token: "radius-4xl", className: "rounded-4xl", role: "× 2.6" },
  ],
} as const
