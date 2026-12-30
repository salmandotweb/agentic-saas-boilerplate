import { describe, expect, it } from "vitest"

import {
  RESERVED_PROJECT_SLUGS,
  RESERVED_SLUGS,
  isReservedSlug,
  isValidSlug,
  slugify,
  withSuffix,
} from "./slugs.js"

describe("slugify", () => {
  it("strips diacritics and punctuation", () => {
    expect(slugify("Ada's Team")).toBe("adas-team")
    expect(slugify("Crème Brûlée Co.")).toBe("creme-brulee-co")
  })

  it("collapses each stretch of separators and trims the ends", () => {
    expect(slugify("  Globex — Labs  ")).toBe("globex-labs")
  })

  it("falls back when nothing usable remains", () => {
    expect(slugify("!!!")).toBe("untitled")
    expect(slugify("!!!", "workspace")).toBe("workspace")
  })

  it("stays within the length limit", () => {
    expect(slugify("a".repeat(80))).toHaveLength(48)
  })
})

describe("isValidSlug", () => {
  it("accepts lowercase words joined by hyphens", () => {
    expect(isValidSlug("globex-labs")).toBe(true)
    expect(isValidSlug("a1")).toBe(true)
  })

  it("refuses edges, uppercase and anything too short", () => {
    expect(isValidSlug("-nope")).toBe(false)
    expect(isValidSlug("nope-")).toBe(false)
    expect(isValidSlug("Nope")).toBe(false)
    expect(isValidSlug("a")).toBe(false)
    expect(isValidSlug(7)).toBe(false)
  })
})

describe("withSuffix", () => {
  it("shortens the base so the whole slug still fits", () => {
    expect(withSuffix("globex-labs", "2")).toBe("globex-labs-2")
    expect(withSuffix("a".repeat(48), "2")).toHaveLength(48)
  })
})

describe("RESERVED_SLUGS", () => {
  it("lists each word once, and only words a slug could be", () => {
    // Otherwise a reserved word could be taken, or listed twice.
    expect(new Set(RESERVED_SLUGS).size).toBe(RESERVED_SLUGS.length)
    for (const slug of RESERVED_SLUGS) {
      expect(isValidSlug(slug), slug).toBe(true)
    }
  })

  it("answers for a slug no Workspace may take", () => {
    expect(isReservedSlug("settings")).toBe(true)
    expect(isReservedSlug("pricing")).toBe(true)
    expect(isReservedSlug("dashboard")).toBe(true)
    // The Terms of Service and the Privacy Policy, at `/terms` and `/privacy`.
    expect(isReservedSlug("terms")).toBe(true)
    expect(isReservedSlug("privacy")).toBe(true)
    // No page, but the web host serves `/api/v1/*` from the same origin.
    expect(isReservedSlug("api")).toBe(true)
    expect(isReservedSlug("globex")).toBe(false)
  })
})

describe("RESERVED_PROJECT_SLUGS", () => {
  it("reserves the two words the Project routes use, each a word a slug could be", () => {
    expect([...RESERVED_PROJECT_SLUGS]).toEqual(["settings", "new"])
    for (const slug of RESERVED_PROJECT_SLUGS) {
      expect(isValidSlug(slug), slug).toBe(true)
    }
  })
})
