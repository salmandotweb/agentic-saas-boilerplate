import { apiConfig } from "../api.config.js"
import {
  canonicalJson,
  idempotencyKeyExpiry,
  idempotencyKeyFault,
  type RequestFingerprint,
  requestHash,
} from "./idempotency-key.js"

const invite: RequestFingerprint = {
  actor: "user:01990000-0000-7000-8000-000000000030",
  method: "POST",
  path: "/api/v1/workspaces/ws_01j9xk3m4np6q7r8s9t0v1w2x3/members",
  body: { email: "sam@example.com", role: "viewer" },
}

describe("requestHash", () => {
  it("is a SHA-256 in hex, the same for the same request", () => {
    expect(requestHash(invite)).toMatch(/^[0-9a-f]{64}$/)
    expect(requestHash({ ...invite })).toBe(requestHash(invite))
  })

  it("does not change with the order the body's keys were sent in", () => {
    expect(
      requestHash({
        ...invite,
        body: { role: "viewer", email: "sam@example.com" },
      })
    ).toBe(requestHash(invite))
  })

  it.each([
    ["another body", { body: { email: "sam@example.com", role: "admin" } }],
    ["another path", { path: "/api/v1/workspaces/ws_other/members" }],
    ["another method", { method: "PATCH" }],
    ["another caller", { actor: "user:01990000-0000-7000-8000-000000000031" }],
    ["no body", { body: undefined }],
  ])("changes with %s", (_, change) => {
    expect(requestHash({ ...invite, ...change })).not.toBe(requestHash(invite))
  })

  it("reads the method in any case", () => {
    expect(requestHash({ ...invite, method: "post" })).toBe(requestHash(invite))
  })
})

describe("canonicalJson", () => {
  it("sorts keys at every depth and drops undefined members", () => {
    expect(
      canonicalJson({ b: [{ z: 1, a: null }], a: "x", c: undefined })
    ).toBe('{"a":"x","b":[{"a":null,"z":1}]}')
  })

  it("writes scalars as JSON does", () => {
    expect(canonicalJson("é\n")).toBe(JSON.stringify("é\n"))
    expect(canonicalJson(1.5)).toBe("1.5")
    expect(canonicalJson(null)).toBe("null")
  })
})

describe("idempotencyKeyFault", () => {
  it("accepts the web's key and any visible ASCII up to the limit", () => {
    expect(idempotencyKeyFault("5f0c3a1e9b2d4c6f8a7e1d3b5c9f2a40")).toBeNull()
    expect(idempotencyKeyFault("a")).toBeNull()
    expect(
      idempotencyKeyFault("k".repeat(apiConfig.idempotencyKeyMaxLength))
    ).toBeNull()
  })

  it.each([
    ["empty", ""],
    ["too long", "k".repeat(apiConfig.idempotencyKeyMaxLength + 1)],
    ["two headers joined", "one, two"],
    ["a space", "a b"],
    ["non-ASCII", "clé"],
  ])("refuses a key that is %s, in a sentence", (_, key) => {
    expect(idempotencyKeyFault(key)).toBe(
      `Use 1 to ${apiConfig.idempotencyKeyMaxLength} visible characters, with no spaces, for the Idempotency-Key.`
    )
  })
})

describe("idempotencyKeyExpiry", () => {
  it("is idempotencyKeyTtlHours after the answer", () => {
    const now = new Date("2026-09-25T10:00:00.000Z")
    expect(idempotencyKeyExpiry(now).toISOString()).toBe(
      "2026-09-26T10:00:00.000Z"
    )
    expect(apiConfig.idempotencyKeyTtlHours).toBe(24)
  })
})
