/**
 * The colours and type every mail is drawn in. Email clients read neither
 * CSS variables nor a stylesheet, so each value is written out here and
 * applied inline: the one file in this package that spells a colour. The
 * neutrals are the light theme of `packages/ui/src/styles/globals.css`: ink
 * on white, neutral borders.
 */

// The brand, as the light theme's shade. `pnpm init:project` rewrites this line.
export const BRAND = "#4f46e5"

/** Ink on white, neutral lines, and the brand for the one button a mail has. */
export const colors = {
  /** `--foreground`: headings and body text. */
  ink: "#0a0a0a",
  /** `--muted-foreground`: notes, the fallback link, the footer. */
  muted: "#666666",
  /** `--border`: the card's edge and the rule above the footer. */
  border: "#e5e5e5",
  /** `--card`: the card the mail sits on. */
  surface: "#ffffff",
  /** `--muted`: the page around the card. */
  canvas: "#f5f5f5",
  brand: BRAND,
  /** White or ink, whichever reads better on the brand. */
  brandForeground: foregroundOn(BRAND),
} as const

/**
 * System stacks: a mail cannot rely on the web app's vendored Aspekta and
 * Geist Mono, so each falls back to what the reader's device has.
 */
export const fonts = {
  sans: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
} as const

/** `--radius`: every corner is a hard 2px. */
export const radius = "2px"

/**
 * The text colour for a fill: white or ink, whichever contrasts more with
 * it by WCAG 2.2 — the rule `scripts/init-project.mjs` applies to
 * `--brand-foreground`, so a brand chosen there reads the same on the
 * button in a mail as on the web.
 */
export function foregroundOn(hex: string): "#ffffff" | "#0a0a0a" {
  const white = "#ffffff"
  const ink = "#0a0a0a"
  return contrast(hex, white) >= contrast(hex, ink) ? white : ink
}

/** WCAG 2.2 contrast ratio between two `#rrggbb` colours, 1 to 21. */
function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05)
}

/** WCAG 2.2 relative luminance of a `#rrggbb` colour. */
function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
    const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
