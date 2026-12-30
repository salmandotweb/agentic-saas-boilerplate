import { RESERVED_SLUGS } from "@acme/shared/constants/slugs"

import {
  isReservedProjectSlug,
  isReservedWorkspaceSlug,
  isValidSlug,
  SLUG_MAX_LENGTH,
  slugify,
  uniqueSlug,
} from "./slug.js"

describe("slugify", () => {
  it("lowercases and hyphenates", () => {
    expect(slugify("Northwind Labs")).toBe("northwind-labs")
    expect(slugify("QA  &  Launch")).toBe("qa-launch")
  })

  it("folds accents rather than dropping the letter", () => {
    expect(slugify("Café Ops")).toBe("cafe-ops")
    expect(slugify("Zürich Team")).toBe("zurich-team")
  })

  it("joins an apostrophe to its word, as the shared slugify does", () => {
    expect(slugify("Ada's workspace")).toBe("adas-workspace")
    expect(slugify("Ada’s workspace")).toBe("adas-workspace")
  })

  it("trims stray separators", () => {
    expect(slugify("  --hello--  ")).toBe("hello")
    expect(slugify("!!!")).toBe("")
  })

  it("never exceeds the maximum length or ends in a hyphen", () => {
    const long = slugify("a ".repeat(60))
    expect(long.length).toBeLessThanOrEqual(SLUG_MAX_LENGTH)
    expect(long.endsWith("-")).toBe(false)
  })

  it("always produces something isValidSlug accepts, or nothing", () => {
    for (const name of ["Northwind Labs", "Café Ops", "X1", "a".repeat(200)]) {
      const slug = slugify(name)
      if (slug.length >= 2) expect(isValidSlug(slug)).toBe(true)
    }
  })
})

describe("isValidSlug", () => {
  it("accepts lowercase hyphenated words", () => {
    expect(isValidSlug("northwind-labs")).toBe(true)
    expect(isValidSlug("a1")).toBe(true)
  })

  it("rejects edges, doubles, case and length", () => {
    for (const bad of [
      "-lead",
      "trail-",
      "double--hyphen",
      "Upper",
      "has space",
      "a",
      "x".repeat(SLUG_MAX_LENGTH + 1),
      "",
    ]) {
      expect(isValidSlug(bad), bad).toBe(false)
    }
  })
})

describe("reserved slugs", () => {
  it("reserves the web's top-level segments, from the one shared list", () => {
    // The one shared list the web's route table is held to, `settings` and
    // `pricing` among it. `api` names no page but is the web host's rewrite
    // to this API.
    for (const slug of ["settings", "pricing", "dashboard", "docs", "api"]) {
      expect(isReservedWorkspaceSlug(slug), slug).toBe(true)
    }
    expect(isReservedWorkspaceSlug("acme")).toBe(false)
  })

  it("reserves only settings and new inside a Workspace", () => {
    expect(isReservedProjectSlug("settings")).toBe(true)
    expect(isReservedProjectSlug("new")).toBe(true)
    // A Project's routes go by its id, never under its slug, so a word the
    // Workspace list reserves is free here.
    expect(isReservedProjectSlug("projects")).toBe(false)
    expect(isReservedProjectSlug("checkout-revamp")).toBe(false)
  })

  it("lists only valid slugs, so a reserved word could otherwise be taken", () => {
    for (const slug of RESERVED_SLUGS) {
      expect(isValidSlug(slug), slug).toBe(true)
    }
  })
})

describe("uniqueSlug", () => {
  it("returns the base when it is free", () => {
    expect(uniqueSlug("acme", new Set())).toBe("acme")
  })

  it("counts up until it finds a free one", () => {
    expect(uniqueSlug("acme", new Set(["acme"]))).toBe("acme-2")
    expect(uniqueSlug("acme", new Set(["acme", "acme-2", "acme-3"]))).toBe(
      "acme-4"
    )
  })

  it("keeps the suffixed slug inside the maximum length", () => {
    const base = "x".repeat(SLUG_MAX_LENGTH)
    const result = uniqueSlug(base, new Set([base]))
    expect(result.length).toBeLessThanOrEqual(SLUG_MAX_LENGTH)
    expect(result.endsWith("-2")).toBe(true)
  })

  it("pads a base that is too short to be a slug", () => {
    expect(uniqueSlug("x", new Set())).toBe("x-workspace")
  })

  it("takes a random tail once the numbers run out", () => {
    const taken = new Set([
      "ab",
      ...Array.from({ length: 5 }, (_, i) => `ab-${i + 2}`),
    ])
    expect(uniqueSlug("ab", taken, 5, () => "c0ffee")).toBe("ab-c0ffee")
    const slug = uniqueSlug("ab", taken, 5)
    expect(slug).toMatch(/^ab-[0-9a-f]{6}$/)
    expect(taken.has(slug)).toBe(false)
  })

  it("keeps a random tail inside the maximum length too", () => {
    const base = "x".repeat(SLUG_MAX_LENGTH)
    const taken = new Set([base, `${base.slice(0, SLUG_MAX_LENGTH - 2)}-2`])
    const slug = uniqueSlug(base, taken, 2, () => "abcdef")
    expect(slug).toHaveLength(SLUG_MAX_LENGTH)
    expect(slug.endsWith("-abcdef")).toBe(true)
  })

  it("never leaves a double hyphen where a cut meets a hyphen", () => {
    // Bases with a hyphen at every position the numbered (-2) or random
    // (-xxxxxx) tail could cut at: each result must still be a slug.
    for (let at = 30; at < SLUG_MAX_LENGTH; at += 1) {
      const base = `${"a".repeat(at)}-${"b".repeat(SLUG_MAX_LENGTH - at - 1)}`
      const numbered = uniqueSlug(base, new Set([base]))
      const random = uniqueSlug(base, new Set([base]), 1, () => "c0ffee")
      expect(isValidSlug(numbered), numbered).toBe(true)
      expect(isValidSlug(random), random).toBe(true)
    }
  })

  it("gives up rather than looping forever", () => {
    const taken = new Set([
      "ab",
      ...Array.from({ length: 5 }, (_, i) => `ab-${i + 2}`),
      "ab-same",
    ])
    expect(() => uniqueSlug("ab", taken, 5, () => "same")).toThrow(
      /No free slug/
    )
  })
})
