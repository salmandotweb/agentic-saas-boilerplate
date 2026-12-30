import { describe, expect, it } from "vitest"

import {
  ID_PREFIXES,
  InvalidIdError,
  decodeCrockford,
  displayId,
  encodeCrockford,
  idPattern,
  idTimestamp,
  idToUuid,
  isId,
  newId,
  newUuid,
  parseId,
  uuidToId,
} from "./ids.js"

describe("newId", () => {
  it("renders the prefix and 26 base32 characters", () => {
    const id = newId(ID_PREFIXES.project)
    expect(id).toMatch(idPattern("proj"))
    expect(id.slice("proj_".length)).toHaveLength(26)
  })

  it("encodes the creation time, so ids sort by age", () => {
    const earlier = newId("proj", Date.parse("2026-01-01T00:00:00Z"))
    const later = newId("proj", Date.parse("2026-06-01T00:00:00Z"))
    expect(earlier < later).toBe(true)
    expect(idTimestamp(earlier)).toBe(Date.parse("2026-01-01T00:00:00Z"))
  })
})

describe("newUuid", () => {
  it("writes a canonical version 7 uuid for the database", () => {
    expect(newUuid()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    )
  })
})

describe("parseId", () => {
  it.each(Object.entries(ID_PREFIXES))(
    "round-trips %s ids through the database form",
    (_entity, prefix) => {
      const uuid = newUuid()
      const id = uuidToId(uuid, prefix)
      expect(id).toMatch(idPattern(prefix))
      expect(parseId(id, prefix).uuid).toBe(uuid)
      expect(idToUuid(id, prefix)).toBe(uuid)
    }
  )

  it("refuses an id of the wrong kind", () => {
    const workspace = newId(ID_PREFIXES.workspace)
    expect(() => parseId(workspace, "proj")).toThrow(InvalidIdError)
    expect(isId(workspace, "proj")).toBe(false)
    expect(isId(workspace, "ws")).toBe(true)
  })

  it("refuses a body that is not 26 base32 characters", () => {
    expect(() => parseId("proj_nope", "proj")).toThrow(InvalidIdError)
    expect(isId("proj_iiiiiiiiiiiiiiiiiiiiiiiiii", "proj")).toBe(false)
    expect(isId(42, "proj")).toBe(false)
  })

  it("refuses a raw uuid, which names no kind of entity", () => {
    expect(() => parseId(newUuid(), "proj")).toThrow(InvalidIdError)
  })

  it("refuses a body past the 128 bits a uuid holds", () => {
    // 26 characters carry 130 bits, so the first may only be 0 to 7.
    expect(isId(`proj_7${"z".repeat(25)}`, "proj")).toBe(true)
    expect(isId(`proj_8${"0".repeat(25)}`, "proj")).toBe(false)
  })
})

describe("uuidToId", () => {
  it("refuses a uuid that is not in canonical form", () => {
    expect(() => uuidToId("not-a-uuid", "proj")).toThrow(InvalidIdError)
  })
})

describe("encodeCrockford", () => {
  it("is its own inverse", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255])
    expect(decodeCrockford(encodeCrockford(bytes), bytes.length)).toEqual(bytes)
  })

  it("rejects a character outside the alphabet", () => {
    expect(() => decodeCrockford("u".repeat(26), 16)).toThrow(InvalidIdError)
  })
})

describe("displayId", () => {
  it("keeps the prefix and the last six characters", () => {
    expect(displayId("proj_01j9xk3m4np6q7r8s9t0v1w2x3")).toBe("proj_v1w2x3")
    expect(displayId("nonsense")).toBe("nonsense")
  })
})

describe("ID_PREFIXES", () => {
  it("registers every prefix of the registry's Identifiers table, and no other", () => {
    expect(ID_PREFIXES).toStrictEqual({
      user: "usr",
      session: "sess",
      identity: "ident",
      workspace: "ws",
      invitation: "inv",
      project: "proj",
      auditEvent: "evt",
      serviceToken: "key",
      aiGeneration: "gen",
      conversation: "conv",
      message: "msg",
    })
  })

  it("gives every entity a prefix of its own, in lowercase letters", () => {
    // `idPattern` writes a prefix into a RegExp as it is, so it has to be a
    // plain word, and two entities sharing one would parse as each other.
    const prefixes = Object.values(ID_PREFIXES)
    expect(new Set(prefixes).size).toBe(prefixes.length)
    for (const prefix of prefixes) {
      expect(prefix).toMatch(/^[a-z]+$/)
    }
  })

  it("has no mem: a Member is addressed by its usr_ id", () => {
    const prefixes: readonly string[] = Object.values(ID_PREFIXES)
    expect(prefixes).not.toContain("mem")
    expect(Object.keys(ID_PREFIXES)).not.toContain("member")
  })
})
