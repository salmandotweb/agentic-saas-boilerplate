import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

import { CORS_ALLOWED_HEADERS, CORS_EXPOSED_HEADERS } from "./api.constants.js"

/**
 * The registry's rule for the two CORS lists (`00-registry.md` § HTTP names):
 * they are the authoritative lists, and "adding a header the browser sends
 * or reads here means adding it there". So every header either list names is
 * a row of that table, and a header nothing designs cannot reach the browser
 * unregistered.
 */

const REGISTRY = fileURLToPath(
  new URL("../../../../docs/architecture/00-registry.md", import.meta.url)
)

/** Fetch's own request headers, which the registry does not rename. */
const FETCH_STANDARD = new Set(["Authorization", "Content-Type"])

/** The header names in the first column of the registry's HTTP names table. */
function registeredHeaders(): Set<string> {
  const text = readFileSync(REGISTRY, "utf8")
  const section = text.split(/^## HTTP names$/m)[1]?.split(/^## /m)[0] ?? ""
  const names = new Set<string>()
  for (const line of section.split("\n")) {
    if (!line.startsWith("|")) continue
    const first = line.split("|")[1] ?? ""
    for (const [, name] of first.matchAll(/`([A-Za-z][A-Za-z-]*)`/g)) {
      names.add(name!)
    }
  }
  return names
}

describe("the CORS header lists", () => {
  const registered = registeredHeaders()

  it("reads the registry's HTTP names table", () => {
    expect(registered).toContain("X-Request-Id")
    expect(registered).toContain("Idempotency-Key")
  })

  it.each([
    ["CORS_ALLOWED_HEADERS", CORS_ALLOWED_HEADERS],
    ["CORS_EXPOSED_HEADERS", CORS_EXPOSED_HEADERS],
  ] as const)("name only headers the registry holds: %s", (_list, headers) => {
    const unregistered = headers.filter(
      (header) => !FETCH_STANDARD.has(header) && !registered.has(header)
    )
    expect(unregistered).toEqual([])
  })
})
