import { existsSync, readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import { describe, expect, it } from "vitest"

import { ROUTE_TABLE } from "@/lib/routes"

/**
 * Scope 08's route map, over the pages: every row of the route table
 * (`ROUTE_TABLE`, which `lib/routes.test.ts` holds to the registry)
 * resolves to exactly one page, in whichever route group it sits.
 */

const APP = dirname(fileURLToPath(import.meta.url))

/** The route groups under `app/`, and the root itself (`""`). */
const GROUPS = [
  "",
  ...readdirSync(APP, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\(.+\)$/.test(entry.name))
    .map((entry) => entry.name),
]

/** The page folder a route's segment names: `:id` is `[id]`, `:slug*` is `[[...slug]]`. */
function folderOf(segment: string): string {
  if (!segment.startsWith(":")) return segment
  return segment.endsWith("*")
    ? `[[...${segment.slice(1, -1)}]]`
    : `[${segment.slice(1)}]`
}

/** `page.tsx` files that serve a row. */
function pagesOf(path: string): string[] {
  const segments = path.split("/").filter(Boolean).map(folderOf)
  return GROUPS.map((group) =>
    join(APP, group, ...segments, "page.tsx")
  ).filter((page) => existsSync(page))
}

describe("every route", () => {
  it.each(ROUTE_TABLE.map((path) => [path]))(
    "%s resolves to a page of its own",
    (path) => {
      expect(pagesOf(path)).toHaveLength(1)
    }
  )
})

describe("the shell's location", () => {
  /** Every source file under a directory, tests and the gallery aside. */
  function sources(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        return entry.name === "design-system" || entry.name === "node_modules"
          ? []
          : sources(path)
      }
      return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
        ? [path]
        : []
    })
  }

  it("is the switcher: no page, feature or shell component renders a breadcrumb", () => {
    // Scope 08, Top bar: there is no breadcrumb; the gallery alone shows the
    // primitive, for surfaces outside the shell.
    const web = join(APP, "..")
    const files = ["app", "components", "features"].flatMap((dir) =>
      sources(join(web, dir))
    )
    expect(files.length).toBeGreaterThan(50)
    for (const file of files) {
      expect(readFileSync(file, "utf8"), file).not.toContain(
        "@acme/ui/components/breadcrumb"
      )
    }
  })
})
