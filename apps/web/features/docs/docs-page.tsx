import { APP_NAME } from "@acme/shared/constants/app"
import { cn } from "@acme/ui/lib/utils"
import { ArrowRightIcon } from "lucide-react"
import Link from "next/link"
import type { ReactNode } from "react"

import { docsPath } from "@/lib/routes"

import { ArticleHeader } from "./article-header"
import { DOC_PAGES, type DocPage } from "./content"

export function DocsNavigation({ slug }: { slug: string }) {
  return (
    <nav
      aria-label="Documentation"
      className="min-w-0 border-b border-border pb-6 lg:sticky lg:top-24 lg:self-start lg:border-0 lg:pb-0"
    >
      <p className="mb-3 type-label text-muted-foreground">Read the docs</p>
      <ul className="flex flex-wrap gap-1 lg:flex-col">
        {DOC_PAGES.filter((page) => !page.slug.startsWith("concepts/")).map(
          (page) => (
            <li key={page.slug}>
              <Link
                href={docsPath(page.slug)}
                aria-current={slug === page.slug ? "page" : undefined}
                className={cn(
                  "block rounded-md px-3 py-2 type-body transition-colors outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                  slug === page.slug
                    ? "bg-muted font-medium text-foreground"
                    : "text-muted-foreground"
                )}
              >
                {page.slug ? page.title : "Overview"}
              </Link>
            </li>
          )
        )}
      </ul>
      {slug.startsWith("concepts") ? (
        <ul className="mt-4 grid grid-cols-2 gap-1 border-t border-border pt-4 sm:grid-cols-3 lg:grid-cols-1">
          {DOC_PAGES.filter((page) => page.slug.startsWith("concepts/")).map(
            (page) => (
              <li key={page.slug}>
                <Link
                  href={docsPath(page.slug)}
                  aria-current={slug === page.slug ? "page" : undefined}
                  className={cn(
                    "block rounded-md px-3 py-1.5 type-body outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                    slug === page.slug
                      ? "font-medium text-primary"
                      : "text-muted-foreground"
                  )}
                >
                  {page.title}
                </Link>
              </li>
            )
          )}
        </ul>
      ) : null}
    </nav>
  )
}

/** The page after `slug` in reading order, which is `DOC_PAGES` order. */
function nextPage(slug: DocPage["slug"]): DocPage | undefined {
  const index = DOC_PAGES.findIndex((page) => page.slug === slug)
  return index === -1 ? undefined : DOC_PAGES[index + 1]
}

export function DocsPage({
  page,
  children,
}: {
  page: DocPage
  children: ReactNode
}) {
  const next = nextPage(page.slug)
  return (
    <div className={cn("border-b border-border", !page.slug && "bg-grid")}>
      <div className="mx-auto grid w-full max-w-7xl gap-8 px-4 py-10 sm:px-6 lg:grid-cols-[210px_minmax(0,1fr)] lg:gap-14 lg:py-14">
        <DocsNavigation slug={page.slug} />
        <article className="max-w-4xl min-w-0">
          <ArticleHeader eyebrow={`${APP_NAME} docs`} title={page.title}>
            {page.description}
          </ArticleHeader>
          {children}
          {next ? (
            <footer className="mt-12 border-t border-border pt-5">
              <Link
                href={docsPath(next.slug)}
                className="inline-flex items-center gap-2 rounded-sm type-body text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Next: {next.title}
                <ArrowRightIcon aria-hidden className="size-4" />
              </Link>
            </footer>
          ) : null}
        </article>
      </div>
    </div>
  )
}

export function DocsCards({ concepts = false }: { concepts?: boolean }) {
  const pages = DOC_PAGES.filter((page) =>
    concepts
      ? page.slug.startsWith("concepts/")
      : page.slug && !page.slug.startsWith("concepts/")
  )
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {pages.map((page) => (
        <Link
          key={page.slug}
          href={docsPath(page.slug)}
          className="rounded-md border border-border bg-card p-5 transition-colors outline-none hover:border-primary focus-visible:ring-2 focus-visible:ring-ring"
        >
          <h2 className="type-h4">{page.title}</h2>
          <p className="mt-2 type-body text-muted-foreground">
            {page.description}
          </p>
        </Link>
      ))}
    </div>
  )
}
