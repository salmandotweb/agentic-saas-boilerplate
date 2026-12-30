import { randomBytes } from "node:crypto"

import type { ConfigService } from "@nestjs/config"
import { MEMBER_ROLE } from "@acme/shared/constants/enums"
import { pageQuerySchema } from "@acme/shared/schemas"

import type { Env } from "../../config/env.js"
import { ProblemException } from "../problems/problem.exception.js"
import {
  CursorCodec,
  cursorKeys,
  type CursorScope,
  decodeCursor,
  encodeCursor,
  InvalidCursorError,
} from "./cursor.js"

const WORKSPACE = "0192f3a1-7c4e-7b1a-9d2e-5f60a8b3c411"
const SCOPE: CursorScope = ["projects", WORKSPACE, false]
const POSITION = [
  "2026-09-23T08:10:10.123456Z",
  "0192f3a1-7c4e-7b1a-9d2e-5f60a8b3c412",
]

function appKey(id: string): string {
  return `${id}:${randomBytes(32).toString("base64")}`
}

function codec(key: string | undefined): CursorCodec {
  return new CursorCodec({
    get: () => key,
  } as unknown as ConfigService<Env, true>)
}

describe("encodeCursor and decodeCursor", () => {
  const keys = cursorKeys(appKey("k1"))

  it("round-trips a position for the scope that signed it", () => {
    const cursor = encodeCursor(keys, SCOPE, POSITION)
    expect(decodeCursor(keys, SCOPE, cursor)).toEqual(POSITION)
  })

  it("refuses the cursor under another scope: another list, filter or Workspace", () => {
    const cursor = encodeCursor(keys, SCOPE, POSITION)
    const others: CursorScope[] = [
      ["members", WORKSPACE, false],
      ["projects", WORKSPACE, true],
      ["projects", "0192f3a1-7c4e-7b1a-9d2e-5f60a8b3c499", false],
    ]
    for (const scope of others) {
      expect(() => decodeCursor(keys, scope, cursor)).toThrow(
        InvalidCursorError
      )
    }
  })

  it("refuses an edited position, even with the signature left alone", () => {
    const cursor = encodeCursor(keys, SCOPE, POSITION)
    const [, signature] = cursor.split(".")
    const forged = Buffer.from(
      JSON.stringify({ v: 1, p: ["1970-01-01T00:00:00.000000Z", POSITION[1]] })
    ).toString("base64url")
    expect(() => decodeCursor(keys, SCOPE, `${forged}.${signature}`)).toThrow(
      InvalidCursorError
    )
  })

  it("refuses garbage", () => {
    for (const cursor of ["", "abc", "a.b.c", "!!!.???"]) {
      expect(() => decodeCursor(keys, SCOPE, cursor)).toThrow(
        InvalidCursorError
      )
    }
  })

  it("verifies with every listed key and signs with the first, so a key can rotate", () => {
    const old = appKey("old")
    const next = appKey("new")
    const signedBefore = encodeCursor(cursorKeys(old), SCOPE, POSITION)
    const rotated = cursorKeys(`${next},${old}`)
    expect(decodeCursor(rotated, SCOPE, signedBefore)).toEqual(POSITION)
    expect(() => decodeCursor(cursorKeys(next), SCOPE, signedBefore)).toThrow(
      InvalidCursorError
    )
  })
})

describe("CursorCodec", () => {
  it("pages rows fetched one past the limit and signs the next cursor", () => {
    const cursors = codec(appKey("k1"))
    const rows = [1, 2, 3].map((n) => ({ at: `t${n}`, id: `id${n}` }))
    const page = cursors.page(rows, SCOPE, { limit: 2 }, (row) => [
      row.at,
      row.id,
    ])
    expect(page.rows).toHaveLength(2)
    expect(page.nextCursor).not.toBeNull()
    expect(
      cursors.keyset(SCOPE, { limit: 2, cursor: page.nextCursor! })
    ).toEqual({ after: ["t2", "id2"], take: 3 })
  })

  it("ends the list with a null cursor when nothing is left", () => {
    const cursors = codec(undefined)
    const page = cursors.page([{ id: "a" }], SCOPE, { limit: 2 }, (row) => [
      row.id,
    ])
    expect(page.nextCursor).toBeNull()
  })

  it("issues cursors pageQuerySchema accepts back, however long the name in the position", () => {
    const cursors = codec(appKey("k1"))
    const longest = MEMBER_ROLE.reduce((a, b) => (b.length > a.length ? b : a))
    for (const name of [
      "漢".repeat(120),
      "😀".repeat(60),
      "\u0001".repeat(120),
      "a".repeat(120),
    ]) {
      const rows = [1, 2].map((n) => ({
        role: longest,
        name,
        id: `0192f3a1-7c4e-7b1a-9d2e-5f60a8b3c41${n}`,
      }))
      const roster: CursorScope = ["members", WORKSPACE, false]
      const { nextCursor } = cursors.page(rows, roster, { limit: 1 }, (row) => [
        row.role,
        row.name,
        row.id,
      ])
      expect(pageQuerySchema.safeParse({ cursor: nextCursor }).success).toBe(
        true
      )
      expect(
        cursors.keyset(roster, { limit: 1, cursor: nextCursor! }).after
      ).toEqual([longest, name, rows[0]!.id])
    }
  })

  it("answers a cursor it did not issue with 422 on `cursor`", () => {
    const issued = codec(appKey("k1")).page(
      [{ id: "a" }, { id: "b" }],
      SCOPE,
      { limit: 1 },
      (row) => [row.id]
    ).nextCursor!
    try {
      codec(appKey("k2")).keyset(SCOPE, { limit: 1, cursor: issued })
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(ProblemException)
      expect(error).toMatchObject({
        code: "validation_failed",
        errors: [{ path: "cursor" }],
      })
    }
  })
})
