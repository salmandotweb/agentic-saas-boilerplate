import { SUPPORT_EMAIL } from "@acme/shared/constants/app"

import { DOC_PAGES } from "@/features/docs/content"
import { ROUTE_TABLE, docsPath } from "@/lib/routes"

const ORIGIN = "https://site.test"

/** A `ROUTE_TABLE` row as a pattern: `:name` is one segment, `:name*` any. */
function rowPattern(row: string): RegExp {
  const source = row.replace(/\/:\w+\*$/, "(?:/.*)?").replace(/:\w+/g, "[^/]+")
  return new RegExp(`^${source}$`)
}

/**
 * Whether a link on the public site goes somewhere that exists (scope 09): a
 * docs page `DOC_PAGES` lists, or a row of `ROUTE_TABLE` (ADR-006) — with
 * the `next` it carries held to the same rule — or a mail to support. The
 * marketing and docs tests hold every link they render to it, so a page
 * that goes away fails the test of every link still pointing at it.
 */
export function isRealPage(href: string): boolean {
  if (href.startsWith("mailto:")) return href === `mailto:${SUPPORT_EMAIL}`
  const url = new URL(href, ORIGIN)
  if (url.origin !== ORIGIN) return false
  const next = url.searchParams.get("next")
  if (next !== null && !isRealPage(next)) return false
  const docs = docsPath()
  if (url.pathname === docs || url.pathname.startsWith(`${docs}/`)) {
    return DOC_PAGES.some((page) => docsPath(page.slug) === url.pathname)
  }
  return ROUTE_TABLE.some((row) => rowPattern(row).test(url.pathname))
}
