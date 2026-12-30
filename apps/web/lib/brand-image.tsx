import "server-only"

import { readFile } from "node:fs/promises"
import { join } from "node:path"

import { ACME_MARK_PATH } from "@acme/ui/components/brand"

import { readThemes, type Theme } from "@/app/design-system/contrast"

/**
 * What the favicon, the home-screen icon and the image a shared link shows
 * are drawn with. They are pictures made outside the page, so its stylesheet
 * never reaches them — and still no colour is written here: each is a token
 * read from `globals.css`, the one file a colour is defined in, by the same
 * reader the contrast check uses. A palette changed there, or the brand
 * `pnpm init:project` writes, reaches them with no second copy to keep in
 * step.
 */

/** From the app's own directory, where the build and the server both run. */
const STYLESHEET = join(
  process.cwd(),
  "../../packages/ui/src/styles/globals.css"
)

/** A token's colour in a form the image renderer takes: `ink("foreground")`. */
export type Ink = (token: string) => string

/**
 * The colours `css` defines for `theme`, by token. A token it does not define
 * throws, naming it: a picture drawn in a colour that is not there should
 * fail the build, not ship in the renderer's default.
 */
export function inkOf(css: string, theme: Theme = "light"): Ink {
  const tokens = readThemes(css)[theme]
  return (token) => {
    const rgb = tokens[token]
    if (!rgb) {
      throw new Error(
        `globals.css defines no colour --${token} for the ${theme} theme`
      )
    }
    return `rgb(${rgb.join(", ")})`
  }
}

/** The stylesheet's own colours. Light: a picture cannot follow a theme. */
export async function readInk(theme: Theme = "light"): Promise<Ink> {
  return inkOf(await readFile(STYLESHEET, "utf8"), theme)
}

/** The mark alone, in one colour, as `AcmeMark` draws it on a page. */
export function ImageMark({ size, colour }: { size: number; colour: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <path d={ACME_MARK_PATH} fill={colour} />
    </svg>
  )
}

/** How much of its tile the mark's box takes. */
const MARK_IN_TILE = 0.75

/**
 * The mark on ink, the gallery's "On ink" pair: a `foreground` tile under a
 * `background` mark. A tile and not the bare mark, since an icon sits on a
 * surface it cannot know — a light tab strip, a dark one, a home screen —
 * and the mark in either ink alone disappears on one of them.
 */
export function ImageTile({
  size,
  radius = 0,
  ink,
}: {
  size: number
  radius?: number
  ink: Ink
}) {
  return (
    <div
      style={{
        width: size,
        height: size,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        borderRadius: radius,
        background: ink("foreground"),
      }}
    >
      <ImageMark
        size={Math.round(size * MARK_IN_TILE)}
        colour={ink("background")}
      />
    </div>
  )
}
