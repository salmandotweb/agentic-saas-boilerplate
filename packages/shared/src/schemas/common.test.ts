import { describe, expect, it } from "vitest"

import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "../constants/app.js"
import { MEMBER_ROLE } from "../constants/enums.js"
import { ID_PREFIXES, newId, newUuid } from "../types/ids.js"
import {
  actorSchema,
  costCentsSchema,
  cursorPageSchema,
  envelopeSchema,
  idSchema,
  isTimeZone,
  isWindowBound,
  pageQuerySchema,
  queryFlagSchema,
  repeatableEnum,
  timeZoneSchema,
  timestampSchema,
  windowBoundSchema,
} from "./common.js"
import { workspaceSchema } from "./workspace.js"

describe("idSchema", () => {
  it("accepts an id of its own prefix and nothing else", () => {
    const schema = idSchema(ID_PREFIXES.project)
    expect(schema.safeParse(newId("proj")).success).toBe(true)
    expect(schema.safeParse(newId("ws")).success).toBe(false)
    expect(schema.safeParse("proj_short").success).toBe(false)
  })

  it("refuses a raw uuid and names the prefix it wanted", () => {
    const parsed = idSchema(ID_PREFIXES.project).safeParse(newUuid())
    expect(parsed.error?.issues[0]?.message).toBe(
      "Enter a valid proj_ identifier."
    )
  })
})

describe("timestampSchema", () => {
  it("requires an offset", () => {
    expect(timestampSchema.safeParse("2026-09-21T10:00:00Z").success).toBe(true)
    expect(timestampSchema.safeParse("2026-09-21T10:00:00").success).toBe(false)
  })
})

describe("pageQuerySchema", () => {
  it("defaults the page size and coerces the string a query gives it", () => {
    expect(pageQuerySchema.parse({})).toEqual({ limit: DEFAULT_PAGE_SIZE })
    expect(pageQuerySchema.parse({ limit: "10" })).toEqual({ limit: 10 })
  })

  it("refuses more rows than the API will serve, and fewer than one", () => {
    for (const limit of [MAX_PAGE_SIZE + 1, 0, "2.5"]) {
      expect(pageQuerySchema.safeParse({ limit }).success, String(limit)).toBe(
        false
      )
    }
  })

  it("takes back any cursor the API issues, up to its ceiling", () => {
    expect(
      pageQuerySchema.safeParse({ cursor: "a".repeat(2_048) }).success
    ).toBe(true)
    expect(
      pageQuerySchema.safeParse({ cursor: "a".repeat(2_049) }).success
    ).toBe(false)
  })
})

describe("pageQuerySchema.extend", () => {
  it("stays strict, so an unknown query parameter is refused", () => {
    const schema = pageQuerySchema.extend({ include_archived: queryFlagSchema })
    expect(schema.safeParse({ include_archived: "true", q: "x" }).success).toBe(
      false
    )
  })
})

describe("costCentsSchema", () => {
  it("counts whole cents and refuses a fraction of one", () => {
    expect(costCentsSchema.safeParse(0).success).toBe(true)
    expect(costCentsSchema.safeParse(1_250).success).toBe(true)
    expect(costCentsSchema.safeParse(12.5).success).toBe(false)
  })

  it("refuses a negative charge", () => {
    expect(costCentsSchema.safeParse(-1).success).toBe(false)
  })
})

describe("actorSchema", () => {
  it("allows a system actor with no row behind it", () => {
    const parsed = actorSchema.safeParse({
      type: "system",
      id: null,
      display_name: "Acme",
    })
    expect(parsed.success).toBe(true)
  })

  it("names a person a user and a machine credential a service token", () => {
    for (const actor of [
      { type: "user", id: newId("usr"), display_name: "Ada Lovelace" },
      { type: "service_token", id: newId("key"), display_name: "Deploy bot" },
    ]) {
      expect(actorSchema.safeParse(actor).success, actor.type).toBe(true)
    }
  })

  it("refuses a Workspace role in place of an actor type", () => {
    const actor = { id: newId("usr"), display_name: "Ada Lovelace" }
    for (const type of MEMBER_ROLE) {
      expect(actorSchema.safeParse({ ...actor, type }).success, type).toBe(
        false
      )
    }
  })
})

describe("cursorPageSchema", () => {
  it("wraps any item schema in the one list envelope", () => {
    const page = cursorPageSchema(workspaceSchema).safeParse({
      data: [],
      next_cursor: null,
      has_more: false,
    })
    expect(page.success).toBe(true)
  })
})

describe("envelopeSchema", () => {
  it("wraps one resource in data and nothing else", () => {
    const schema = envelopeSchema(idSchema(ID_PREFIXES.project))
    expect(schema.safeParse({ data: newId("proj") }).success).toBe(true)
    expect(schema.safeParse(newId("proj")).success).toBe(false)
    expect(
      schema.safeParse({ data: newId("proj"), next_cursor: null }).success
    ).toBe(false)
  })
})

describe("queryFlagSchema", () => {
  it("reads true and false and refuses anything else", () => {
    expect(queryFlagSchema.parse("true")).toBe(true)
    expect(queryFlagSchema.parse("false")).toBe(false)
    expect(queryFlagSchema.safeParse("1").success).toBe(false)
  })
})

describe("repeatableEnum", () => {
  const roles = repeatableEnum(MEMBER_ROLE)

  // Sorted, so `?role=viewer&role=admin` and `?role=admin&role=viewer` are
  // one query and a cursor issued for either serves both.
  it("reads a parameter given once or repeated as one sorted set", () => {
    expect(roles.parse("viewer")).toEqual(["viewer"])
    expect(roles.parse(["viewer", "admin", "viewer"])).toEqual([
      "admin",
      "viewer",
    ])
  })

  it("refuses a value outside the set, and more values than it holds", () => {
    expect(roles.safeParse("guest").success).toBe(false)
    expect(roles.safeParse(["admin", "guest"]).success).toBe(false)
    // More entries than there are roles is a crafted query, not a filter.
    const repeated = Array.from(
      { length: MEMBER_ROLE.length + 1 },
      () => "admin"
    )
    expect(roles.safeParse(repeated).success).toBe(false)
  })
})

describe("isTimeZone", () => {
  it("accepts UTC and IANA Area/Location names, Etc zones included", () => {
    for (const zone of [
      "UTC",
      "Etc/UTC",
      "Etc/GMT+5",
      "Etc/GMT-14",
      "Europe/Berlin",
      "Asia/Kolkata",
      "America/Port-au-Prince",
      "America/Argentina/Buenos_Aires",
    ])
      expect(isTimeZone(zone), zone).toBe(true)
  })

  it("accepts every zone the runtime lists", () => {
    const zones = Intl.supportedValuesOf("timeZone")
    expect(zones.length).toBeGreaterThan(300)
    expect(zones.filter((zone) => !isTimeZone(zone))).toEqual([])
  })

  it("refuses the offsets PostgreSQL reads with the sign reversed", () => {
    for (const zone of ["+05:00", "-05:00", "+05", "-05", "+0530", "-0500"])
      expect(isTimeZone(zone), zone).toBe(false)
  })

  it("refuses the legacy names PostgreSQL reads as abbreviations", () => {
    for (const zone of ["CET", "EET", "WET", "MET", "EST", "IST", "BST", "GMT"])
      expect(isTimeZone(zone), zone).toBe(false)
    expect(isTimeZone("EST5EDT")).toBe(false)
  })

  it("refuses a name the runtime does not know", () => {
    expect(isTimeZone("Mars/Olympus")).toBe(false)
    expect(isTimeZone("")).toBe(false)
    expect(timeZoneSchema.safeParse("Europe/Berlin").success).toBe(true)
    expect(timeZoneSchema.safeParse("-05:00").success).toBe(false)
  })
})

describe("windowBoundSchema", () => {
  it("takes an instant from 1970 through 9999", () => {
    for (const value of [
      "1970-01-01T00:00:00Z",
      "2026-09-26T12:00:00.000Z",
      "9999-12-31T23:59:59.999Z",
    ])
      expect(windowBoundSchema.safeParse(value).success, value).toBe(true)
  })

  it("refuses the years PostgreSQL cannot read and the time before 1970", () => {
    for (const value of [
      "0000-01-01T00:00:00Z",
      "0001-06-01T00:00:00Z",
      "1969-12-31T23:59:59.999Z",
      // 10000-01-01T13:59:59Z in UTC, written from a western offset.
      "9999-12-31T23:59:59-14:00",
    ])
      expect(windowBoundSchema.safeParse(value).success, value).toBe(false)
    expect(isWindowBound("not a date")).toBe(false)
  })
})
