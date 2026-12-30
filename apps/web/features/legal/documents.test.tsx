import { readdirSync, readFileSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { isRealPage } from "@/features/marketing/links"
import { LEGAL_ROUTES, ROUTE_TABLE, isMarketingPath } from "@/lib/routes"

import { LEGAL_PAGES, LEGAL_STATUS } from "./content"
import { LegalDocumentPage } from "./document-page"
import { legalDocument, readLegalDocument } from "./documents"

vi.mock("server-only", () => ({}))

const WEB = join(dirname(fileURLToPath(import.meta.url)), "../..")
const CONTENT = join(WEB, "content/legal")
const LEGAL_FILES = readdirSync(CONTENT)
  .filter((file) => file.endsWith(".mdx"))
  .sort()

/**
 * The words each outline opens with, kept in both files and named in their
 * own comments. A page that is published with them still in it was
 * published unwritten.
 */
const OUTLINE_MARKER = "This page is an outline"

/** An MDX comment, which only whoever edits the file reads. */
const MDX_COMMENT = /\{\/\*[\s\S]*?\*\/\}/g

/**
 * What is wrong with publishing a legal file as it stands, in words for
 * whoever set the status, or `null`. It reads the file as text and leaves
 * its comments out, since the one that explains the sentence quotes it.
 */
function unwrittenOutline(file: string, source: string): string | null {
  const text = source.replace(MDX_COMMENT, "")
  const published = /\bstatus\s*=\s*["'`]published["'`]/.test(text)
  if (!published || !text.includes(OUTLINE_MARKER)) return null
  return [
    `content/legal/${file} says status = "published" but is still the outline:`,
    `it opens with "${OUTLINE_MARKER}".`,
    "Replace every section with your own text and delete that opening sentence,",
    'or set status back to "draft" until the text is written.',
  ].join(" ")
}

/** Every source file of the web app, tests and build output aside. */
function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      return entry.name === "node_modules" || entry.name.startsWith(".")
        ? []
        : sourceFiles(path)
    }
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
      ? [path]
      : []
  })
}

function Text() {
  return <p>Text</p>
}

/** A file's exports, as `documents.ts` meets them: anything at all. */
function fileWith(values: { status: unknown; lastUpdated: unknown }) {
  return { default: Text, ...values }
}

describe("readLegalDocument", () => {
  it.each(LEGAL_STATUS)("reads a file that says %s", (status) => {
    const document = readLegalDocument(
      "terms",
      fileWith({ status, lastUpdated: "2027-01-15" })
    )

    expect(document).toMatchObject({
      id: "terms",
      path: LEGAL_ROUTES.terms,
      title: "Terms of Service",
      status,
      lastUpdated: "2027-01-15",
      Content: Text,
    })
  })

  it.each([["Published"], ["live"], [""], [true], [undefined]])(
    "stops on a status of %j, naming the file and the two words",
    (status) => {
      expect(() =>
        readLegalDocument(
          "privacy",
          fileWith({ status, lastUpdated: "2026-12-30" })
        )
      ).toThrow(
        /content\/legal\/privacy\.mdx: status must be "draft" or "published"/
      )
    }
  )

  it.each([
    ["30/12/2026"],
    ["2026-12-30T00:00:00Z"],
    ["2026-02-30"],
    ["2026-13-01"],
    [20261230],
    [undefined],
  ])("stops on a last-updated day of %j", (lastUpdated) => {
    expect(() =>
      readLegalDocument("terms", fileWith({ status: "draft", lastUpdated }))
    ).toThrow(/content\/legal\/terms\.mdx: lastUpdated must be a day/)
  })
})

/**
 * The files as they stand, whichever status their builder has set: these
 * hold after a page is published, so publishing breaks no test.
 */
describe("the legal pages' files", () => {
  it("are one per page, and every page is a public route of its own", () => {
    expect(LEGAL_FILES).toEqual(
      LEGAL_PAGES.map((page) => `${page.id}.mdx`).sort()
    )
    expect(LEGAL_PAGES.map((page) => page.path)).toEqual(
      Object.values(LEGAL_ROUTES)
    )
    for (const page of LEGAL_PAGES) {
      expect(ROUTE_TABLE).toContain(page.path)
      expect(isMarketingPath(page.path), page.path).toBe(true)
    }
  })

  it.each(LEGAL_PAGES)(
    "$id.mdx says draft or published, and a real day it last changed",
    ({ id }) => {
      const document = legalDocument(id)

      expect(LEGAL_STATUS).toContain(document.status)
      expect(document.lastUpdated).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    }
  )

  it.each(LEGAL_PAGES)(
    "$id.mdx draws its sections, and every link in it goes to a real page",
    ({ id, title }) => {
      const { container } = render(<LegalDocumentPage id={id} />)

      expect(
        screen.getByRole("heading", { level: 1, name: title })
      ).toBeInTheDocument()
      expect(
        screen.getAllByRole("heading", { level: 2 }).length
      ).toBeGreaterThan(5)
      const links = [...container.querySelectorAll("a[href]")]
      expect(links.length).toBeGreaterThan(0)
      for (const link of links) {
        const href = link.getAttribute("href")!
        expect(isRealPage(href), href).toBe(true)
      }
    }
  )

  it.each(LEGAL_PAGES)(
    "$id.mdx links with DocLink and a route constant, never a path spelt out",
    async ({ id }) => {
      const source = await readFile(join(CONTENT, `${id}.mdx`), "utf8")

      expect(source).not.toMatch(/<a[\s>]/)
      expect(source).not.toMatch(/\]\(\//)
      expect(source).not.toMatch(/href="/)
    }
  )

  it("link to each other, so a reader of one finds the other", () => {
    const { container, unmount } = render(<LegalDocumentPage id="terms" />)
    expect(
      container.querySelector(`a[href="${LEGAL_ROUTES.privacy}"]`)
    ).not.toBeNull()
    unmount()

    const privacy = render(<LegalDocumentPage id="privacy" />)
    expect(
      privacy.container.querySelector(`a[href="${LEGAL_ROUTES.terms}"]`)
    ).not.toBeNull()
  })
})

/**
 * Setting `status` is all it takes to publish, so the one thing a test can
 * still catch is publishing the outline itself: it reads each file as text.
 */
describe("publishing a legal page", () => {
  const outline = [
    '{/* The outline opens with a sentence that starts "This page is an outline". */}',
    "",
    'export const status = "draft"',
    'export const lastUpdated = "2026-12-30"',
    "",
    "This page is an outline, not the terms themselves.",
    "",
  ].join("\n")
  const published = (source: string) =>
    source.replace('status = "draft"', 'status = "published"')

  it("fails for a file that is still the outline, and says what to do", () => {
    const problem = unwrittenOutline("terms.mdx", published(outline))

    expect(problem).toContain("content/legal/terms.mdx")
    expect(problem).toContain('status = "published"')
    expect(problem).toContain(`"${OUTLINE_MARKER}"`)
    expect(problem).toContain("Replace every section with your own text")
    expect(problem).toContain("delete that opening sentence")
    expect(problem).toContain('set status back to "draft"')
  })

  it("passes for the outline while it is a draft", () => {
    expect(unwrittenOutline("terms.mdx", outline)).toBeNull()
  })

  it("passes once the opening sentence is gone, though the comment still names it", () => {
    const written = published(outline).replace(
      "This page is an outline, not the terms themselves.",
      "These terms are between you and us."
    )

    expect(written).toContain(OUTLINE_MARKER)
    expect(unwrittenOutline("terms.mdx", written)).toBeNull()
  })

  it.each(LEGAL_FILES)("%s is not published as the outline", (file) => {
    const problem = unwrittenOutline(
      file,
      readFileSync(join(CONTENT, file), "utf8")
    )

    expect(problem, problem ?? undefined).toBeNull()
  })

  it.each(LEGAL_FILES)(
    "%s names the opening sentence in its own comment, for whoever deletes the outline",
    (file) => {
      const source = readFileSync(join(CONTENT, file), "utf8")
      const comments = (source.match(MDX_COMMENT) ?? []).join("\n")
      const opensAsOutline = source
        .replace(MDX_COMMENT, "")
        .includes(OUTLINE_MARKER)

      // Vacuous once a builder has written the page: nothing left to name.
      expect(!opensAsOutline || comments.includes(OUTLINE_MARKER)).toBe(true)
    }
  )
})

/**
 * The legal files stay on the server: one module reads them, it is marked
 * `server-only` so the build refuses a browser bundle that reaches it, and
 * no client module asks it for anything. What a client component needs
 * comes down as plain data (`publishedLegalLinks`).
 */
describe("the legal files on the server", () => {
  const sources = sourceFiles(WEB).map((path) => ({
    name: relative(WEB, path).replaceAll("\\", "/"),
    text: readFileSync(path, "utf8"),
  }))
  const READER = "features/legal/documents.ts"
  const imports = (text: string, pattern: RegExp) =>
    [...text.matchAll(/from\s+"([^"]+)"/g)].some(([, specifier]) =>
      pattern.test(specifier!)
    )

  it("are imported by one module, which is server-only", () => {
    const importers = sources
      .filter(({ text }) => imports(text, /content\/legal\//))
      .map(({ name }) => name)

    expect(importers).toEqual([READER])
    expect(sources.find(({ name }) => name === READER)?.text).toMatch(
      /^import "server-only"$/m
    )
  })

  it("are never asked for by a client module", () => {
    const clients = sources.filter(({ text }) =>
      /^["']use client["']/m.test(text)
    )
    expect(clients.length).toBeGreaterThan(0)

    const offenders = clients
      .filter(
        ({ name, text }) =>
          imports(text, /^@\/features\/legal\/(documents|document-page)$/) ||
          (name.startsWith("features/legal/") &&
            imports(text, /^\.\/(documents|document-page)$/))
      )
      .map(({ name }) => name)

    expect(offenders).toEqual([])
  })
})
