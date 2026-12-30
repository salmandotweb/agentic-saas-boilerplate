// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import ts from "typescript"
import { describe, expect, it } from "vitest"

import { ROUTE_TABLE } from "@/lib/routes"

/**
 * Scope 08's screen inventory, each screen whole: its page with
 * every layout, loading, error and not-found file above it, and every module
 * of `apps/web` and `packages/ui` those reach — every state it can show,
 * dialogs and failures included, not only the one a test happens to render.
 * Over that, two of scope 10's bars:
 *
 * - at most one brand `highlight` on a screen: a `highlight`
 *   or `cta-highlight` variant named anywhere but a type, or a class drawing
 *   the `highlight` colour, outside the variant's own definition (`cva`);
 * - every moment shown in the User's zone, relative under a day, with its
 *   exact value on hover and focus: through `Timestamp`
 *   (`components/timestamp.tsx`), never a `<time>` or a date formatter of a
 *   screen's own.
 *
 * And one of 08's own: the marketing pair never reaches the session, so it
 * keeps `next-themes`' local preference only (Theme).
 *
 * `/` and `/pricing` are the marketing pair, outside the app's bar; they
 * prove the highlight detector finds the one each shows. The docs are marketing
 * too, and so are `/terms` and `/privacy`, whose "Last updated" is a calendar
 * day rather than a moment; `/design-system` is the specimen of every variant,
 * highlight included, not a screen with an action.
 */

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const APP = join(WEB, "app")
const UI_SRC = resolve(WEB, "../../packages/ui/src")

const NOT_SCREENS = new Set([
  "/",
  "/pricing",
  "/docs/:slug*",
  "/terms",
  "/privacy",
  "/design-system",
])
const MARKETING = ["/", "/pricing"]

/** The route groups under `app/`, and the root itself (`""`). */
const GROUPS = [
  "",
  ...readdirSync(APP, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\(.+\)$/.test(entry.name))
    .map((entry) => entry.name),
]

/** What renders around a page on its way down from `app/`. */
const BOUNDARIES = [
  "layout.tsx",
  "template.tsx",
  "loading.tsx",
  "error.tsx",
  "not-found.tsx",
]

/** The page folder a route's segment names: `:id` is `[id]`, `:slug*` is `[[...slug]]`. */
function folderOf(segment: string): string {
  if (!segment.startsWith(":")) return segment
  return segment.endsWith("*")
    ? `[[...${segment.slice(1, -1)}]]`
    : `[${segment.slice(1)}]`
}

function pageOf(path: string): string {
  const segments = path.split("/").filter(Boolean).map(folderOf)
  const pages = GROUPS.map((group) =>
    join(APP, group, ...segments, "page.tsx")
  ).filter((page) => existsSync(page))
  expect(pages, path).toHaveLength(1)
  return pages[0]!
}

/** The page and every boundary file between it and `app/`. */
function screenRoots(page: string): string[] {
  const roots = [page]
  let dir = dirname(page)
  for (;;) {
    for (const name of BOUNDARIES) {
      const file = join(dir, name)
      if (existsSync(file)) roots.push(file)
    }
    if (dir === APP) break
    dir = dirname(dir)
  }
  return roots
}

const EXTENSIONS = ["", ".tsx", ".ts", "/index.tsx", "/index.ts"]

/** A module specifier as a file in `apps/web` or `packages/ui`, or null. */
function resolveImport(from: string, specifier: string): string | null {
  let base: string | null = null
  if (specifier.startsWith("@/")) base = join(WEB, specifier.slice(2))
  else if (specifier.startsWith("@acme/ui/")) {
    base = join(UI_SRC, specifier.slice("@acme/ui/".length))
  } else if (specifier.startsWith(".")) {
    base = resolve(dirname(from), specifier)
  }
  if (base === null) return null
  for (const extension of EXTENSIONS) {
    const file = `${base}${extension}`
    if (existsSync(file) && /\.tsx?$/.test(file)) return file
  }
  return null
}

const sources = new Map<string, ts.SourceFile>()

function parse(file: string): ts.SourceFile {
  let source = sources.get(file)
  if (!source) {
    source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
      file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    )
    sources.set(file, source)
  }
  return source
}

/** Every module specifier `file` names, as written. */
function specifiersOf(file: string): string[] {
  const found: string[] = []
  const visit = (node: ts.Node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      found.push(node.moduleSpecifier.text)
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      found.push(node.arguments[0].text)
    }
    ts.forEachChild(node, visit)
  }
  visit(parse(file))
  return found
}

function importsOf(file: string): string[] {
  return specifiersOf(file)
    .map((specifier) => resolveImport(file, specifier))
    .filter((resolved): resolved is string => resolved !== null)
}

/** Every module a screen's files reach, themselves included. */
function closure(roots: readonly string[]): string[] {
  const seen = new Set<string>()
  const queue = [...roots]
  while (queue.length > 0) {
    const file = queue.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    queue.push(...importsOf(file))
  }
  return [...seen].sort()
}

function nameOf(file: string): string {
  return relative(resolve(WEB, "../.."), file).replaceAll("\\", "/")
}

/** Inside a `cva(...)` call: a variant's definition, not a use of it. */
function inVariantDefinition(node: ts.Node): boolean {
  for (let at = node.parent; at; at = at.parent) {
    if (
      ts.isCallExpression(at) &&
      ts.isIdentifier(at.expression) &&
      at.expression.text === "cva"
    ) {
      return true
    }
  }
  return false
}

const HIGHLIGHT_VARIANTS = new Set(["highlight", "cta-highlight"])
const HIGHLIGHT_CLASS =
  /(?<![\w-])(?:[\w[\]=/.-]+:)*(?:bg|text|border|ring|inset-ring|outline|fill|stroke|from|via|to|decoration|shadow|caret|accent)-highlight(?![\w-])/g

/** Each place `file` names the highlight, as `path:line: what`. */
function highlightSites(file: string): string[] {
  const source = parse(file)
  const sites: string[] = []
  const report = (node: ts.Node, what: string) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart())
    sites.push(`${nameOf(file)}:${line + 1}: ${what}`)
  }
  const visit = (node: ts.Node) => {
    if (
      (ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node)) &&
      !inVariantDefinition(node) &&
      // A prop typed `"default" | "highlight"` allows the highlight; only
      // the value passed draws it.
      !ts.isLiteralTypeNode(node.parent)
    ) {
      const isName =
        (ts.isPropertyAssignment(node.parent) && node.parent.name === node) ||
        ts.isImportDeclaration(node.parent) ||
        ts.isExportDeclaration(node.parent)
      if (!isName && HIGHLIGHT_VARIANTS.has(node.text)) report(node, node.text)
      for (const [match] of node.text.matchAll(HIGHLIGHT_CLASS)) {
        report(node, match)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return sites
}

/** The date formatters a screen would format a moment with by hand. */
const DATE_FORMATTERS = new Set([
  "formatZonedDate",
  "formatZonedDateTime",
  "formatZonedTime",
  "formatExactDateTime",
  "formatRelativeTime",
])
const TIMESTAMP_HOME = new Set([
  join(WEB, "components", "timestamp.tsx"),
  join(WEB, "components", "formatters.ts"),
])

/** Each `<time>` or date formatter a file uses, but `Timestamp`'s own. */
function handFormattedMoments(file: string): string[] {
  if (TIMESTAMP_HOME.has(file) || !file.startsWith(WEB)) return []
  const source = parse(file)
  const found: string[] = []
  const report = (node: ts.Node, what: string) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart())
    found.push(`${nameOf(file)}:${line + 1}: ${what}`)
  }
  const visit = (node: ts.Node) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.tagName.getText() === "time"
    ) {
      report(node, "<time>")
    } else if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      DATE_FORMATTERS.has(node.expression.text)
    ) {
      report(node, `${node.expression.text}()`)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

const screens = ROUTE_TABLE.filter((path) => !NOT_SCREENS.has(path)).map(
  (path) => [path, closure(screenRoots(pageOf(path)))] as const
)

describe("the screen inventory", () => {
  it("is every route but the marketing site and the gallery", () => {
    expect(screens.map(([path]) => path)).toEqual([
      "/sign-in",
      "/sign-up",
      "/verify",
      "/reset",
      "/invite/:token",
      "/dashboard",
      "/projects",
      "/projects/:projectId",
      "/projects/:projectId/settings",
      "/ai",
      "/chat",
      "/chat/:conversationId",
      "/settings",
      "/settings/members",
      "/settings/billing",
      "/settings/audit-log",
      "/settings/service-tokens",
      "/account",
      "/account/security",
    ])
  })

  it("reaches the shell, its 404 and the design system from an app screen", () => {
    const dashboard = new Map(screens).get("/dashboard")!.map(nameOf)
    expect(dashboard).toEqual(
      expect.arrayContaining([
        "apps/web/app/(app)/layout.tsx",
        "apps/web/app/(app)/not-found.tsx",
        "apps/web/components/app-topbar.tsx",
        "apps/web/components/app-sidebar.tsx",
        "apps/web/components/command-palette.tsx",
        "packages/ui/src/components/button.tsx",
      ])
    )
  })
})

describe("one highlight a screen", () => {
  it.each(MARKETING)(
    "finds the one highlight action %s shows, so the count below is real",
    (path) => {
      const sites = closure(screenRoots(pageOf(path))).flatMap(highlightSites)
      expect(sites).toHaveLength(1)
    }
  )

  it.each(screens)("%s shows at most one", (_path, modules) => {
    const sites = modules.flatMap(highlightSites)
    expect(sites.length, sites.join("\n")).toBeLessThanOrEqual(1)
  })
})

describe("the marketing pair's theme (scope 08, Theme)", () => {
  const SESSION = join(WEB, "hooks", "use-session.ts")

  it("is where an app screen reaches the account's theme, so the check below is real", () => {
    expect(new Map(screens).get("/dashboard")).toContain(SESSION)
  })

  it.each(MARKETING)(
    "%s never reaches the session, which applies and writes the account's theme, so it keeps this browser's own",
    (path) => {
      expect(closure(screenRoots(pageOf(path))).map(nameOf)).not.toContain(
        nameOf(SESSION)
      )
    }
  )
})

describe("every moment a screen shows", () => {
  it.each(screens)(
    "%s goes through Timestamp: the User's zone, relative under a day, exact on hover and focus",
    (_path, modules) => {
      expect(modules.flatMap(handFormattedMoments)).toEqual([])
    }
  )

  it("is caught when a screen formats one by hand", () => {
    const members = join(
      WEB,
      "features",
      "members",
      "components",
      "members-view.tsx"
    )
    const handMade = ts.createSourceFile(
      members,
      `import { formatZonedDate } from "@/components/formatters"
export const Joined = ({ at }: { at: string }) => <time dateTime={at}>{formatZonedDate(at, "UTC")}</time>`,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX
    )
    sources.set(members, handMade)
    try {
      expect(handFormattedMoments(members)).toEqual([
        "apps/web/features/members/components/members-view.tsx:2: <time>",
        "apps/web/features/members/components/members-view.tsx:2: formatZonedDate()",
      ])
    } finally {
      sources.delete(members)
    }
  })
})
