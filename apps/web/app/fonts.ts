import { Geist_Mono } from "next/font/google"
import localFont from "next/font/local"

// Aspekta (variable font, SIL OFL 1.1) — headings and body, as in the design.
// Geist Mono — labels, metadata, metrics and code. The CSS variables are what
// packages/ui's `@theme` block reads; nothing in the app names a font family
// directly, and the file ships from the design system rather than a CDN.
//
// A module of their own because two documents draw with them: the root
// layout, and `global-error.tsx`, which replaces it and brings its own.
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
