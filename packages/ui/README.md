# @acme/ui

The design system: the colour, type and geometry tokens, the shadcn/ui
component layer (built on **Base UI**, not Radix), the vendored fonts, and the
small hooks and formatting helpers that `apps/web` renders with. `apps/api`
never depends on this package, and nothing in it runs on the server-only side.

The house style is **neutral plus one brand colour**: a grey scale for every
surface, line and piece of text, ink for every action, and a single brand
colour, set once per project, for the loudest action on a screen and for
focus. Type is Aspekta with Geist Mono, headings sit at weight 500, and every
corner is a hard 2px.

There is **no build step and no barrel file**. TypeScript and CSS sources are
exported directly and compiled by whichever app consumes them.

## Consuming it

Add the workspace dependency:

```json
"dependencies": {
  "@acme/ui": "workspace:*"
}
```

Import the stylesheet once, in the app's root layout:

```tsx
import "@acme/ui/globals.css"
```

Then import one thing per deep path — never a barrel:

```tsx
import { Button } from "@acme/ui/components/button"
import { useIsMobile } from "@acme/ui/hooks/use-mobile"
import { formatDuration } from "@acme/ui/lib/format"
import { cn } from "@acme/ui/lib/utils"
```

The `exports` map backs exactly these shapes:

| Specifier                    | Resolves to                 |
| ---------------------------- | --------------------------- |
| `@acme/ui/globals.css`       | `src/styles/globals.css`    |
| `@acme/ui/components/<name>` | `src/components/<name>.tsx` |
| `@acme/ui/hooks/<name>`      | `src/hooks/<name>.ts`       |
| `@acme/ui/lib/<name>`        | `src/lib/<name>.ts`         |
| `@acme/ui/postcss.config`    | `postcss.config.mjs`        |

Those specifiers are the only supported entry points, inside the package as
well as outside it: components import `cn` from `@acme/ui/lib/utils`, not by a
relative path. `tsconfig.json` maps `@acme/ui/*` to `./src/*` so the
self-reference resolves without a build step.

An app's `postcss.config.mjs` re-exports ours so Tailwind v4 is configured in
one place:

```js
export { default } from "@acme/ui/postcss.config"
```

## Tokens, not colours

`src/styles/globals.css` is the single source of truth for the visual language
and **the only file that writes a colour value**. Components and screens name
a token's class — `bg-primary`, `text-muted-foreground`, `border-border` —
never a hex, an arbitrary colour or Tailwind's own palette (`text-red-600`,
`bg-black/30`); `apps/web/app/design-system/gallery.test.ts` fails on each.
Every token is a CSS variable in `:root` (light), declared again under `.dark`
rather than inverted.

### Roles

| Token                                                                                  | Role                                                                                                                                                    |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `background`, `card`, `popover`, `secondary`, `muted`, `accent`, `border`, `sidebar-*` | The neutral scale: every surface and hairline, each with the text colour drawn on it (`card-foreground`, …).                                            |
| `muted-foreground`                                                                     | Secondary copy, labels and table heads, on any surface.                                                                                                 |
| `primary`                                                                              | Ink: near-black on light, near-white on dark, with the inverse as `primary-foreground`. Buttons, links, tabs, checked controls, the rail's active item. |
| `highlight`                                                                            | The brand, as the **single loudest action on a screen**: the top bar's New project, the marketing hero's `cta-highlight`. Once a screen.                |
| `ring`, `sidebar-ring`                                                                 | Focus, in the brand, so it is always visible and on-brand.                                                                                              |
| `input`                                                                                | A control's only outline; it holds 3:1 against every surface a control sits on (SC 1.4.11).                                                             |
| `success`, `warning`, `destructive`, `info`                                            | Status, each with a foreground, in their own hues — never the brand, so a red brand never reads as an error.                                            |
| `chart-1` … `chart-5`                                                                  | Series fills: `chart-1` is the brand, for the series a chart is about; the rest step through the greys.                                                 |
| `code-*`                                                                               | Syntax colours for code on `muted`.                                                                                                                     |
| `overlay`                                                                              | The scrim under a dialog or sheet, drawn at `/30`.                                                                                                      |

### The brand

The brand is two values in each theme, in a marked block at the top of `:root`
and of `.dark`:

```css
/* BRAND — `pnpm init:project` rewrites the two lines below (and their dark twins). */
--brand: #4f46e5;
--brand-foreground: #ffffff;
```

They are inputs, not utilities: there is **no `bg-brand`**. A screen reaches
the brand only through the tokens that are `var(--brand)` — `highlight`,
`ring`, `sidebar-ring` and `chart-1` (`highlight-foreground` is
`var(--brand-foreground)`) — plus the selection tint, `bg-glow` and
`bg-brand-gradient`. So the brand stays sparing by construction:

- In `packages/ui`, only Button's `highlight` and `cta-highlight` variants and
  Badge's `highlight` variant paint it; a screen opts into one of them, and
  `apps/web/app/screens.test.ts` counts at most one a screen.
- Everything else that needs emphasis is ink: the default Button, `cta`, the
  page-level primary. If two brand-coloured things are on screen at once, one
  of them is wrong.
- The mark in `Brand` is drawn in `currentColor` (ink), never the brand.

`pnpm init:project` sets the brand once, right after cloning. For each theme
it writes a shade of the chosen colour and its foreground: white or near-black,
whichever reaches 4.5:1 on it — `readableForeground()` in
`apps/web/app/design-system/contrast.ts`, plain maths with no runtime imports,
so a script can run it. To change the brand later, edit the four lines by hand
(or run the script again) and run the tests.

### Contrast

Every pair the system draws meets WCAG 2.2 AA in both themes — text 4.5:1, a
focus ring or a control's outline 3:1 — and
`apps/web/app/design-system/contrast.test.ts` holds each one to it, reading
the values straight from this stylesheet. The brand is in those pairs: its
foreground on it, the highlight button's label at rest and hovered, and the
focus ring on every surface it is drawn on, from the page to a highlighted
menu item. A brand too pale or too dark for one of them fails CI, naming the
pair and the ratio; pick a deeper or lighter shade for that theme. The same
check is `contrastFailures(readThemes(css))` for a script. A new pair a screen
draws joins `CONTRAST_PAIRS`, and a token that fails is changed in
`globals.css`, never per screen.

### Type, surfaces, radius

- Type: `type-display`, `type-h1`–`type-h4`, `type-body`, `type-body-lg`,
  `type-label`, `type-code`, `type-metric` — one class instead of composing
  five utilities. Aspekta carries titles and copy, Geist Mono labels,
  metadata, metrics and code; `font-heading` is an alias of the sans face.
  Headings sit at 500: the scale carries the emphasis, not the weight.
- Surfaces: `bg-dots` (behind every EmptyState), `bg-grid`, `bg-glow` (the
  hero and the auth pages, in the brand) and `bg-brand-gradient`.
- Radius: `--radius` is `0.125rem` — corners are sharp everywhere — with a
  multiplier ladder on top of it. Use `rounded-md` / `rounded-lg` /
  `rounded-xl`, never a pixel value. At this base `rounded-lg` reads as a hard
  2px edge and `rounded-full` is still a pill, which is what dots, avatars and
  switches want.

Both faces reach these tokens through the app's root layout — see
[`src/fonts/README.md`](./src/fonts/README.md).

Every token, primitive and pattern is shown at `/design-system`
(`apps/web/app/design-system/`), outside production; its tests fail when a
token or a component here is not listed there.

## Helpers

`src/lib/` and `src/hooks/` stay small and pure — no state, no data fetching,
nothing that belongs in an app.

- `lib/utils` — `cn`, the only class merger in the codebase. Components import
  it from `@acme/ui/lib/utils`; do not hand-compose `clsx` next to it.
- `lib/format` — `formatCurrency`, `formatCents`, `formatPercent`,
  `formatCount`, `formatCompactNumber`, `formatDecimal`, `formatTokens`,
  `formatDuration`, and `EMPTY_VALUE` (`—`), the one number formatter in the
  codebase: `scripts/check-shared-helpers.mjs` fails CI on an
  `Intl.NumberFormat`, a `toFixed(` or a `toLocaleString(` anywhere else. The
  locale is always explicit, so a server render and its hydration produce the
  same string, and a non-finite value renders as `EMPTY_VALUE` rather than
  `NaN`. `formatCurrency` takes major units (a plan's price); money the domain
  stores is an integer count of cents and goes through `formatCents`.
- `lib/keyboard` — `isShortcutBlocked(event)`, the single guard every global
  shortcut runs through, so a hotkey never fires while someone is typing or
  while a dialog, menu or select owns the keyboard.
- `hooks/use-mobile` — `useIsMobile()`, a `useSyncExternalStore` media query
  that reports `false` during SSR instead of flashing a layout.

## Adding a shadcn component

Run the CLI **from this package**, never from an app:

```bash
cd packages/ui
pnpm dlx shadcn@latest add dialog
```

`components.json` sets `style: "base-nova"`, so the registry returns a **Base
UI** implementation: the file arrives using `@base-ui/react/*` primitives and
the `useRender` + `mergeProps` + `render` pattern. There is no `asChild` in this
codebase and no `@radix-ui/*` dependency — do not introduce either.

After the CLI writes the file:

1. Leave the generated `import { cn } from "@acme/ui/lib/utils"` alone —
   `components.json` points the `utils` alias there, so the CLI already emits
   the convention every component in `src/components/` follows.
2. Apply the house pass: `data-slot` on every element, one `cva` exported
   alongside the component, the size scale anchored at `h-8`, and semantic
   tokens only. Focus is drawn at full strength, never faded:
   `outline-none focus-visible:ring-2 focus-visible:ring-ring`, a bordered
   control doubling it with `focus-visible:border-ring`, and a control filled
   in ink or the brand drawing it past
   `focus-visible:ring-offset-2 focus-visible:ring-offset-background`. An item
   inside a popup — a menu, select or command item — highlights with
   `bg-accent` and an inset ring (`focus:inset-ring focus:inset-ring-ring`),
   since `accent` is too close to `popover` to show focus alone. Then list it
   in the gallery (`apps/web/app/design-system/gallery.ts`), whose tests fail
   until you do.
3. New runtime dependencies land in **this** `package.json`, never in an app.
4. Nothing to register: `./components/*` is a wildcard export, so the file is
   importable the moment it exists.

Prefer adding a sibling export (a new variant, a new subcomponent) over forking
a component's markup.

## Scripts

```bash
pnpm lint       # eslint
pnpm typecheck  # tsc --noEmit
pnpm format     # prettier --write "**/*.{ts,tsx}"
```
