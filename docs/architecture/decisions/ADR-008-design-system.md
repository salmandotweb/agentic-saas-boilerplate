# ADR-008 · The design system: neutral palette, one brand colour

**Status:** Accepted · **Date:** 2026-09-28 · **Scope refs:** 08, 09, 10 ·
**Related:** ADR-001

## Context

A template has to look finished on the first run and become someone else's
product in minutes. A strong colour palette makes the first easy and the
second hard: every screen that leans on a signature colour has to be
redesigned when the brand changes. And a design system stays one only while
something enforces it — a raw hex, an arbitrary colour or a second loud
button creeps in one pull request at a time — and while every colour pair it
draws stays readable, in both themes, whatever brand is put into it.

## Decision

**A house style: neutral, with one brand colour.**

- **Colour.** The palette is a neutral scale — ink on white, and its dark
  inversion — plus exactly one brand colour, `--brand`, with its dark shade and
  a readable `--brand-foreground` for each theme, in
  `packages/ui/src/styles/globals.css`, the only file where a colour is
  defined. `pnpm init:project --brand "#rrggbb"` writes it: it mixes the colour
  toward black for the light theme and toward white for the dark one until
  every pair the design system draws it in passes WCAG AA, by the same check
  `contrast.test.ts` holds the stylesheet to.
- **Roles.** `primary` is neutral ink: buttons, links, active states.
  `highlight` is the brand, and has exactly one job — **the single loudest
  action on a screen**: `highlight` for the in-app primary action (the top
  bar's `New project`), `cta-highlight` for the marketing hero. The focus
  ring and the first chart series are the brand too. Status is its own
  set — `success`, `warning`, `info`, `destructive`. A colour that seems
  missing is a new semantic token, never a new hex.
- **Geometry.** `--radius` is `0.125rem`: every corner is a hard 2px, so
  `rounded-lg` reads as square and only `rounded-full` is a pill.
- **Type.** Aspekta (a variable font, vendored in `packages/ui/src/fonts`,
  loaded with `next/font/local`) for text and headings; Geist Mono for labels,
  metadata, metrics and code. Headings sit at weight 500 and the `type-*` scale
  (`type-display`, `type-h1`…`type-h4`, `type-body`, `type-label`,
  `type-metric`, `type-code`) carries the emphasis, one class each.
- **Components.** shadcn/ui on **Base UI** (`style: "base-nova"`), never
  Radix: `cva` variants exported beside each component, `data-slot` on every
  part, `--card-spacing` for card density, and the `cta` / `cta-highlight` /
  `cta-outline` trio for call-to-action pairs. A new primitive is added to
  `packages/ui` with the shadcn CLI and restyled to the house pattern there,
  never re-implemented in an app.
- **Enforcement.** The `/design-system` gallery shows every component, token
  and pattern, and its tests fail on one missing, on a colour outside the
  tokens (a raw hex, an arbitrary value, Tailwind's own palette), on a faded
  focus mark, and on a pair below WCAG 2.2 AA in either theme
  (architecture 05 § The design-system gallery); `app/screens.test.ts` fails
  on two brand-coloured actions on one screen.

## Consequences

- Rebranding is one command and one colour; nothing else in the code names
  it. A brand that cannot be made readable in a theme is refused, with the
  pair that fails.
- Neutral ink carries most of the interface, so the one brand-coloured action
  is unmistakable — and a screen that needs two has a design problem, not a
  colour problem.
- Every new pattern costs a gallery specimen in the same change; that is the
  price of the gallery staying true.
- A product that wants a richer palette adds semantic tokens to
  `globals.css`, with their contrast pairs, and keeps the rules.

## Alternatives considered

- **Keep the source product's signature palette** — handsome, and a redesign
  for every product built from the template.
- **Several accent colours** — more expressive, and the "one loud action"
  rule stops being checkable.
- **shadcn's defaults on Radix, rounded corners** — familiar, but the
  template's components already follow the Base UI pattern, and a default look
  reads as unfinished.
- **A component kit with its own theme (MUI, Chakra)** — fast to start, heavy
  to restyle, and its tokens are not ours to test.
- **CSS modules or CSS-in-JS** — a second styling system beside Tailwind's
  tokens, and colours that escape the one file.
