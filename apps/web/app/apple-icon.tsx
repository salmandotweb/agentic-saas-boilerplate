import { ImageResponse } from "next/og"

import { ImageTile, readInk } from "@/lib/brand-image"

export const size = { width: 180, height: 180 }
export const contentType = "image/png"

/**
 * The icon a phone's home screen shows for the site: the favicon's tile,
 * square to the edge, since the phone rounds the corners itself and fills a
 * transparent one with a colour of its own.
 */
export default async function AppleIcon() {
  const ink = await readInk()
  return new ImageResponse(<ImageTile size={size.width} ink={ink} />, size)
}
