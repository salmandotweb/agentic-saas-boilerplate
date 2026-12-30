import { ImageResponse } from "next/og"

import { ImageTile, readInk } from "@/lib/brand-image"

export const size = { width: 32, height: 32 }
export const contentType = "image/png"

/**
 * The favicon: the mark on its ink tile, drawn at build time in the
 * stylesheet's colours. The corner is the design system's 2px at the 16px a
 * tab shows it at.
 */
export default async function Icon() {
  const ink = await readInk()
  return new ImageResponse(
    <ImageTile size={size.width} radius={size.width / 8} ink={ink} />,
    size
  )
}
