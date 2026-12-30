import { describe, expect, it } from "vitest"

import {
  formatCalendarDate,
  formatZonedDateTime,
  humanizeState,
} from "./formatters"

describe("formatZonedDateTime", () => {
  it("shows a moment in the reader's chosen zone, naming it", () => {
    const formatted = formatZonedDateTime(
      "2026-09-21T08:42:00.000Z",
      "Asia/Tokyo"
    )
    expect(formatted).toMatch(/^21 /)
    expect(formatted).toContain("17:42")
    expect(formatted).toMatch(/GMT\+9|JST/)
  })

  it("falls back to UTC, named, when no zone is chosen", () => {
    const formatted = formatZonedDateTime("2026-09-21T08:42:00.000Z", null)
    expect(formatted).toContain("08:42")
    expect(formatted).toContain("UTC")
  })
})

describe("humanizeState", () => {
  it("humanizes the snake_case state unions", () => {
    expect(humanizeState("on_hold")).toBe("On hold")
    expect(humanizeState("member")).toBe("Member")
  })
})

describe("formatCalendarDate", () => {
  it("writes a day out in words", () => {
    expect(formatCalendarDate("2026-12-30")).toBe("30 December 2026")
    expect(formatCalendarDate("2027-01-01")).toBe("1 January 2027")
  })
})
