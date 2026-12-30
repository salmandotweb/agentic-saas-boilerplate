import { hkdfSync, randomBytes } from "node:crypto"

import { cursorKeys } from "../http/cursor.js"
import { appKeys, signWithFirst, verifiedByAny } from "./app-keys.js"

/**
 * The key ring every use of `APP_ENCRYPTION_KEY` derives from: one purpose's
 * keys by HKDF under its own `info`, the first signing and every one
 * verifying, and a published stand-in outside production.
 */

const ONE = { info: "acme:one:v1", development: "acme-development-one" }
const TWO = { info: "acme:two:v1", development: "acme-development-two" }

function appKey(id: string, material = randomBytes(32)): string {
  return `${id}:${material.toString("base64")}`
}

describe("appKeys", () => {
  it("derives each purpose's keys by HKDF-SHA256 under its own info", () => {
    const material = randomBytes(32)
    const [key] = appKeys(appKey("k1", material), ONE)
    expect(key).toEqual(
      Buffer.from(hkdfSync("sha256", material, Buffer.alloc(0), ONE.info, 32))
    )
    expect(appKeys(appKey("k1", material), TWO)[0]).not.toEqual(key)
  })

  it("is what the cursors are signed with, unchanged", () => {
    const material = randomBytes(32)
    expect(cursorKeys(appKey("k1", material))).toEqual([
      Buffer.from(
        hkdfSync("sha256", material, Buffer.alloc(0), "acme:cursor:v1", 32)
      ),
    ])
  })

  it("keeps the listed order, the signing key first", () => {
    const first = randomBytes(32)
    const second = randomBytes(32)
    const keys = appKeys(
      `${appKey("new", first)}, ${appKey("old", second)}`,
      ONE
    )
    expect(keys).toEqual([
      appKeys(appKey("new", first), ONE)[0],
      appKeys(appKey("old", second), ONE)[0],
    ])
  })

  it("stands in the published development material when no app key is set", () => {
    expect(appKeys(undefined, ONE)).toEqual(appKeys(undefined, ONE))
    expect(appKeys(undefined, ONE)).toHaveLength(1)
    expect(appKeys(undefined, ONE)[0]).not.toEqual(appKeys(undefined, TWO)[0])
  })
})

describe("signWithFirst and verifiedByAny", () => {
  it("verifies what the first key signed, under every listed key, and nothing else", () => {
    const old = appKey("old")
    const next = appKey("new")
    const signedBefore = signWithFirst(appKeys(old, ONE), "ws_1")
    const rotated = appKeys(`${next},${old}`, ONE)

    expect(verifiedByAny(rotated, "ws_1", signedBefore)).toBe(true)
    expect(verifiedByAny(rotated, "ws_1", signWithFirst(rotated, "ws_1"))).toBe(
      true
    )
    expect(verifiedByAny(rotated, "ws_2", signedBefore)).toBe(false)
    expect(verifiedByAny(appKeys(next, ONE), "ws_1", signedBefore)).toBe(false)
    // Another purpose's key, over the same message, is another signature.
    expect(verifiedByAny(appKeys(old, TWO), "ws_1", signedBefore)).toBe(false)
  })

  it("refuses a truncated or empty signature without comparing past its length", () => {
    const keys = appKeys(appKey("k1"), ONE)
    const signature = signWithFirst(keys, "ws_1")
    expect(verifiedByAny(keys, "ws_1", signature.subarray(0, 16))).toBe(false)
    expect(verifiedByAny(keys, "ws_1", Buffer.alloc(0))).toBe(false)
  })
})
