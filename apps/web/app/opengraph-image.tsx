import { APP_NAME, APP_TAGLINE } from "@acme/shared/constants/app"
import { ImageResponse } from "next/og"

import { ImageMark, readInk } from "@/lib/brand-image"

export const alt = `${APP_NAME}: ${APP_TAGLINE}`
export const size = { width: 1200, height: 630 }
export const contentType = "image/png"

/** The edge every part of the picture keeps to. */
const MARGIN = 80

/**
 * The picture a shared link shows, for every page that does not bring its
 * own: the lockup — the mark and the product's name, in ink — over the
 * tagline, on the page's own background. Drawn at build time in the
 * stylesheet's colours.
 *
 * The type is the renderer's own face. It reads TrueType, OpenType and WOFF,
 * and the design system ships Aspekta once, as a variable WOFF2.
 */
export default async function OpenGraphImage() {
  const ink = await readInk()
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: MARGIN,
        background: ink("background"),
        color: ink("foreground"),
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
        <ImageMark size={104} colour={ink("primary")} />
        <div style={{ display: "flex", fontSize: 72 }}>{APP_NAME}</div>
      </div>
      <div
        style={{
          display: "flex",
          maxWidth: size.width - MARGIN * 3,
          fontSize: 60,
          lineHeight: 1.15,
        }}
      >
        {APP_TAGLINE}
      </div>
    </div>,
    size
  )
}
