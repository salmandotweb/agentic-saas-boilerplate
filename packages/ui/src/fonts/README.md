# Fonts

Acme ships **one** font binary: `AspektaVF.woff2`, the unmodified variable
Aspekta released under the SIL Open Font License 1.1. The mono face comes from
`next/font/google`, which downloads and self-hosts it at build time — the
browser never talks to `fonts.googleapis.com`.

| Role | Face       | CSS variable  | Used for                             |
| ---- | ---------- | ------------- | ------------------------------------ |
| Sans | Aspekta    | `--font-sans` | Body copy and every heading          |
| Mono | Geist Mono | `--font-mono` | Labels, metadata, metrics, code, IDs |

Aspekta comes in through `next/font/local`, Geist Mono through
`next/font/google`.

Both licenses ship beside the asset: `LICENSE-Aspekta.txt` (SIL OFL 1.1) and
`LICENSE-Geist.txt`, the upstream license from
[vercel/geist-font](https://github.com/vercel/geist-font/blob/main/LICENSE.txt).
Geist has no binary here because Next.js emits it, but the license travels with
the design system so a consumer never has to go looking for it.

## The chain

1. `apps/web/app/fonts.ts` loads both faces, and `apps/web/app/layout.tsx`
   puts their generated class names on `<html>` (as does `global-error.tsx`,
   the document that replaces the layout when it fails):

   ```tsx
   import { Geist_Mono } from "next/font/google"
   import localFont from "next/font/local"

   export const fontSans = localFont({
     src: "../../../packages/ui/src/fonts/AspektaVF.woff2",
     variable: "--font-sans",
     weight: "100 900",
     display: "swap",
   })

   export const fontMono = Geist_Mono({
     subsets: ["latin"],
     variable: "--font-mono",
   })
   ```

   ```tsx
   <html
     lang="en"
     suppressHydrationWarning
     className={cn(
       "font-sans antialiased",
       fontSans.variable,
       fontMono.variable
     )}
   >
   ```

   The `src` path reaches into this package on purpose: the asset belongs to the
   design system, not to an app, so a second app loads the same file rather than
   copying it.

2. Those class names define `--font-sans` and `--font-mono` on the element.

3. `src/styles/globals.css` picks them up inside `@theme inline`, which is what
   turns them into Tailwind families:

   ```css
   --font-sans: var(--font-sans);
   --font-heading: var(--font-sans);
   --font-mono: var(--font-mono);
   ```

   So `font-sans`, `font-heading` and `font-mono` are real Tailwind utilities,
   and `@layer base` already applies `font-heading` to `h1`–`h4` and `font-mono`
   to `code`, `kbd`, `samp`, `pre`.

## Notes

- Aspekta is loaded as a **single variable file covering weights 100–900**, so
  the whole scale costs one request. Headings sit at 500 — the size scale does
  the emphasis, not the weight — and `display: "swap"` means text paints in the
  fallback rather than not at all.
- `font-heading` is an **alias of the sans face**, not a third font. It exists
  so that changing heading typography later is a one-line token change instead
  of a find-and-replace across components. Use `font-heading` (or the
  `type-h*` / `type-display` / `type-metric` utilities) for anything titular.
- Any new app in the monorepo must load the same two faces with the same two
  variable names, or every token in `globals.css` falls back to the system UI
  stack.
- Adding a third face means adding a `--font-*` variable in the app layout
  **and** mapping it in `@theme inline`. Do not reach for a raw `font-family`
  in a component.
- Replacing `AspektaVF.woff2` means replacing `LICENSE-Aspekta.txt` with it.
  The file here is the upstream release, unmodified; keep it that way so the
  license stays accurate.
