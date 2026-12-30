// @vitest-environment node
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { inflateSync } from "node:zlib"

import { APP_NAME, APP_TAGLINE } from "@acme/shared/constants/app"
import { describe, expect, it, vi } from "vitest"

import * as appleIcon from "./apple-icon"
import { readThemes, type Rgb } from "./design-system/contrast"
import * as icon from "./icon"
import * as shareImage from "./opengraph-image"

vi.mock("server-only", () => ({}))

/**
 * The favicon, the home-screen icon and the image a shared link shows are
 * drawn by code, so each is rendered here and read back as pixels: a PNG at
 * the size its route declares, in the colours `globals.css` defines and no
 * others of its own. A palette changed in the stylesheet — or the brand
 * `pnpm init:project` writes — is then what these draw, with nothing here to
 * update.
 */

const light = readThemes(
  readFileSync(
    fileURLToPath(
      new URL("../../../packages/ui/src/styles/globals.css", import.meta.url)
    ),
    "utf8"
  )
).light

const token = (name: string): Rgb => light[name]!

type Picture = {
  width: number
  height: number
  /** Red, green, blue and alpha at a point. */
  at: (x: number, y: number) => readonly number[]
  /** How much of the picture is exactly this colour, opaque: 0 to 1. */
  share: (colour: Rgb) => number
}

/** The PNG the renderer writes: 8 bits a channel, with alpha, one pass. */
function decodePng(bytes: Uint8Array): Picture {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])

  let width = 0
  let height = 0
  const data: Uint8Array[] = []
  for (let at = 8; at < bytes.length;) {
    const length = view.getUint32(at)
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8))
    const body = bytes.subarray(at + 8, at + 8 + length)
    if (type === "IHDR") {
      width = view.getUint32(at + 8)
      height = view.getUint32(at + 12)
      // Bit depth 8, colour type 6 (RGBA), no interlace.
      expect([body[8], body[9], body[12]]).toEqual([8, 6, 0])
    }
    if (type === "IDAT") data.push(body)
    at += 12 + length
  }

  const CHANNELS = 4
  const stride = width * CHANNELS
  const raw = inflateSync(Buffer.concat(data))
  const pixels = new Uint8Array(height * stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!
    for (let x = 0; x < stride; x++) {
      const left = x >= CHANNELS ? pixels[y * stride + x - CHANNELS]! : 0
      const up = y > 0 ? pixels[(y - 1) * stride + x]! : 0
      const upLeft =
        x >= CHANNELS && y > 0 ? pixels[(y - 1) * stride + x - CHANNELS]! : 0
      const predicted = [
        0,
        left,
        up,
        (left + up) >> 1,
        paeth(left, up, upLeft),
      ][filter]!
      pixels[y * stride + x] =
        (raw[y * (stride + 1) + 1 + x]! + predicted) & 255
    }
  }

  const at = (x: number, y: number) => [
    ...pixels.subarray(
      y * stride + x * CHANNELS,
      y * stride + (x + 1) * CHANNELS
    ),
  ]
  return {
    width,
    height,
    at,
    share: ([r, g, b]) => {
      let count = 0
      for (let i = 0; i < pixels.length; i += CHANNELS) {
        if (
          pixels[i] === r &&
          pixels[i + 1] === g &&
          pixels[i + 2] === b &&
          pixels[i + 3] === 255
        ) {
          count++
        }
      }
      return count / (width * height)
    },
  }
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft
  const [byLeft, byUp, byUpLeft] = [left, up, upLeft].map((value) =>
    Math.abs(estimate - value)
  ) as [number, number, number]
  if (byLeft <= byUp && byLeft <= byUpLeft) return left
  return byUp <= byUpLeft ? up : upLeft
}

type ImageRoute = {
  default: () => Promise<Response>
  size: { width: number; height: number }
  contentType: string
}

async function draw(route: ImageRoute): Promise<Picture> {
  const response = await route.default()
  expect(response.headers.get("content-type")).toBe(route.contentType)
  const picture = decodePng(new Uint8Array(await response.arrayBuffer()))
  expect({ width: picture.width, height: picture.height }).toEqual(route.size)
  return picture
}

const opaque = (colour: Rgb) => [...colour, 255]

describe("the favicon", () => {
  it("is a 32px PNG of the mark on its ink tile, in the stylesheet's colours", async () => {
    expect(icon.size).toEqual({ width: 32, height: 32 })
    const picture = await draw(icon)

    // The tile, above the mark; the mark's upper chevron, at its middle.
    expect(picture.at(16, 2)).toEqual(opaque(token("foreground")))
    expect(picture.at(16, 10)).toEqual(opaque(token("background")))
    // Most of it is tile; the mark is the rest, less its softened edges.
    expect(picture.share(token("foreground"))).toBeGreaterThan(0.5)
    expect(picture.share(token("background"))).toBeGreaterThan(0.05)
  })

  it("rounds its corners, clear to whatever the tab strip is", async () => {
    const picture = await draw(icon)
    for (const [x, y] of [
      [0, 0],
      [31, 0],
      [0, 31],
      [31, 31],
    ] as const) {
      expect(picture.at(x, y)[3]).toBeLessThan(255)
    }
  })
})

describe("the home-screen icon", () => {
  it("is the same tile at 180px, opaque to its corners", async () => {
    expect(appleIcon.size).toEqual({ width: 180, height: 180 })
    const picture = await draw(appleIcon)

    for (const [x, y] of [
      [0, 0],
      [179, 0],
      [0, 179],
      [179, 179],
      [90, 10],
    ] as const) {
      expect(picture.at(x, y)).toEqual(opaque(token("foreground")))
    }
    expect(picture.at(90, 56)).toEqual(opaque(token("background")))
  })
})

describe("the image a shared link shows", () => {
  it("is 1200 by 630, described by the product's name and tagline", () => {
    expect(shareImage.size).toEqual({ width: 1200, height: 630 })
    expect(shareImage.contentType).toBe("image/png")
    expect(shareImage.alt).toBe(`${APP_NAME}: ${APP_TAGLINE}`)
  })

  it("is the lockup and the tagline in ink, on the page's own background", async () => {
    const picture = await draw(shareImage)

    // The page, at every corner and for most of the picture.
    for (const [x, y] of [
      [0, 0],
      [1199, 0],
      [0, 629],
      [1199, 629],
    ] as const) {
      expect(picture.at(x, y)).toEqual(opaque(token("background")))
    }
    expect(picture.share(token("background"))).toBeGreaterThan(0.85)
    // The mark, in the lockup's ink; the words, in the page's.
    expect(picture.share(token("primary"))).toBeGreaterThan(0.002)
    expect(picture.share(token("foreground"))).toBeGreaterThan(0.01)
  })
})
