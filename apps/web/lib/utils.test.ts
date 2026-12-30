import { describe, expect, it } from "vitest"

import { initials } from "./utils"

describe("initials", () => {
  it("takes the first letter of the first and the last word", () => {
    expect(initials("Ada Lovelace")).toBe("AL")
    expect(initials("  grace   brewster murray hopper ")).toBe("GH")
    expect(initials("Ada")).toBe("A")
  })

  it("leaves out an aside in brackets and a word's leading punctuation", () => {
    expect(initials("Alex Morgan (demo)")).toBe("AM")
    expect(initials("Sam Rivera [contractor]")).toBe("SR")
    expect(initials("“Jo” O'Brien")).toBe("JO")
  })

  it("falls back to the aside, then to a question mark", () => {
    expect(initials("(demo)")).toBe("D")
    expect(initials("  ")).toBe("?")
    expect(initials("(…)")).toBe("?")
  })

  it("keeps a letter outside the Basic Multilingual Plane whole", () => {
    expect(initials("𝒜da Lovelace")).toBe("𝒜L")
  })
})
