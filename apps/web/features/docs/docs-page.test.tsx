import { readdirSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { dirname, join, sep } from "node:path"
import { fileURLToPath } from "node:url"
import {
  AI_GENERATION_STATE,
  AUDIT_EVENT,
  MEMBER_ROLE,
  PLAN,
  SERVICE_TOKEN_SCOPE,
} from "@acme/shared"
import { compile } from "@mdx-js/mdx"
import { render, screen, within } from "@testing-library/react"
import type { ComponentType } from "react"
import { describe, expect, it, vi } from "vitest"

import sitemap from "@/app/sitemap"
import { planCopy } from "@/features/marketing/content"
import { isRealPage } from "@/features/marketing/links"
import { PRICING_PLANS } from "@/features/marketing/plans"
import { docsPath, isMarketingPath } from "@/lib/routes"

import { DOC_PAGES, type DocPage } from "./content"
import { DocsCards, DocsPage } from "./docs-page"
import {
  AiGenerationStates,
  AuditEvents,
  MemberRoles,
  PlanSummary,
  TokenScopes,
} from "./reference-tables"

// The sitemap reads which legal pages are published, on the server.
vi.mock("server-only", () => ({}))

const CONTENT = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../content/docs"
)

/** The pages drawn from code; every other page is an MDX file at its slug. */
const DRAWN = new Set<string>(["", "concepts", "api"])
const WRITTEN = DOC_PAGES.filter((page) => !DRAWN.has(page.slug))
const CONCEPTS = DOC_PAGES.filter((page) => page.slug.startsWith("concepts/"))

function pageAt(slug: string): DocPage {
  const page = DOC_PAGES.find((item) => item.slug === slug)
  if (!page) throw new Error(`No docs page at "${slug}"`)
  return page
}

/**
 * Every `href={…}` in a guide, read against the modules the guide imports:
 * `NAME.key` or `fn("argument")`. The typecheck never reads MDX, so a route
 * constant renamed under a guide fails here instead of linking to nowhere.
 */
async function linksOf(source: string): Promise<string[]> {
  const scope = new Map<string, unknown>()
  for (const [, names = "", from = ""] of source.matchAll(
    /^import \{([^}]+)\} from "([^"]+)"$/gm
  )) {
    const exports = (await import(/* @vite-ignore */ from)) as Record<
      string,
      unknown
    >
    for (const name of names
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)) {
      expect(exports, `${from} exports ${name}`).toHaveProperty(name)
      scope.set(name, exports[name])
    }
  }
  return [...source.matchAll(/href=\{([^}]+)\}/g)].map(([, expression]) => {
    const member = /^(\w+)\.(\w+)$/.exec(expression ?? "")
    if (member) {
      const [, owner = "", key = ""] = member
      return String((scope.get(owner) as Record<string, unknown>)[key])
    }
    const call = /^(\w+)\("([^"]*)"\)$/.exec(expression ?? "")
    if (call) {
      const [, name = "", argument = ""] = call
      return String((scope.get(name) as (value: string) => unknown)(argument))
    }
    throw new Error(`Link it cannot read: href={${expression}}`)
  })
}

describe("public documentation", () => {
  it("lists every concept on the concepts page, and only concepts", () => {
    render(<DocsCards concepts />)
    expect(screen.getAllByRole("link")).toHaveLength(CONCEPTS.length)
    for (const concept of CONCEPTS) {
      expect(
        screen.getByRole("link", { name: new RegExp(`^${concept.title}\\b`) })
      ).toHaveAttribute("href", docsPath(concept.slug))
    }
  })

  it("lists the guides on the overview, without the concepts under them", () => {
    render(<DocsCards />)
    expect(
      screen.getAllByRole("link").map((link) => link.getAttribute("href"))
    ).toEqual(
      DOC_PAGES.filter(
        (page) => page.slug && !page.slug.startsWith("concepts/")
      ).map((page) => docsPath(page.slug))
    )
  })

  it("marks the current guide and links the next one in reading order", () => {
    render(
      <DocsPage page={pageAt("quickstart")}>
        <p>Example work</p>
      </DocsPage>
    )
    expect(screen.getByRole("link", { name: "Quickstart" })).toHaveAttribute(
      "aria-current",
      "page"
    )
    expect(
      screen.getByRole("link", { name: "Next: Concepts" })
    ).toHaveAttribute("href", docsPath("concepts"))
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Quickstart"
    )
  })

  it("ends the reading order on its last page", () => {
    render(
      <DocsPage page={DOC_PAGES[DOC_PAGES.length - 1]!}>
        <p>Example work</p>
      </DocsPage>
    )
    expect(
      screen.queryByRole("link", { name: /^Next:/ })
    ).not.toBeInTheDocument()
  })

  it("indexes every public page once, each guide included, and no app page", () => {
    const urls = sitemap().map(({ url }) => new URL(url).pathname)
    expect(new Set(urls).size).toBe(urls.length)
    for (const page of DOC_PAGES) expect(urls).toContain(docsPath(page.slug))
    for (const url of urls) {
      expect(isRealPage(url), url).toBe(true)
      expect(isMarketingPath(url), url).toBe(true)
    }
  })

  it("keeps one MDX file per written page, and no other", () => {
    const files = readdirSync(CONTENT, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".mdx"))
      .map((file) => file.slice(0, -".mdx".length).split(sep).join("/"))
    expect(files.sort()).toEqual(WRITTEN.map((page) => page.slug).sort())
  })

  it("compiles each written page, and every link in one goes to a real page", async () => {
    for (const page of WRITTEN) {
      const source = await readFile(join(CONTENT, `${page.slug}.mdx`), "utf8")
      expect(String(await compile(source))).toContain("function MDXContent")
      // A literal `<a>` skips the styled link and a markdown link can only
      // spell a path out: a guide links with `DocLink` and a route constant.
      expect(source, page.slug).not.toMatch(/<a[\s>]/)
      expect(source, page.slug).not.toMatch(/\]\(\//)
      const links = await linksOf(source)
      expect(links.length, page.slug).toBeGreaterThan(0)
      for (const href of links) {
        expect(isRealPage(href), `${page.slug}: ${href}`).toBe(true)
      }
    }
  })

  it("summarises every plan in upgrade order, with the pricing page's lines", () => {
    render(<PlanSummary />)
    const rows = screen.getAllByRole("row").slice(1)
    expect(
      rows.map((row) => within(row).getAllByRole("cell")[0]?.textContent)
    ).toEqual(PLAN.map((plan) => planCopy[plan].name))
    for (const plan of PRICING_PLANS) {
      const row = rows.find((item) => item.textContent?.startsWith(plan.name))
      for (const line of plan.lines.filter((item) => item.included))
        expect(row, plan.id).toHaveTextContent(line.label)
    }
  })

  it.each([
    ["roles", MemberRoles, MEMBER_ROLE],
    ["AI generation states", AiGenerationStates, AI_GENERATION_STATE],
    ["audit events", AuditEvents, AUDIT_EVENT],
    ["token scopes", TokenScopes, SERVICE_TOKEN_SCOPE],
  ] as const satisfies readonly (readonly [
    string,
    ComponentType,
    readonly string[],
  ])[])(
    "tabulates every one of the %s, from its shared tuple, in words",
    (_name, Table, values) => {
      render(<Table />)
      const rows = screen.getAllByRole("row").slice(1)
      expect(
        rows.map((row) => within(row).getAllByRole("cell")[0]?.textContent)
      ).toEqual([...values])
      for (const row of rows) {
        expect(within(row).getAllByRole("cell")[1]).not.toBeEmptyDOMElement()
      }
    }
  )
})
