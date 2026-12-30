import type { ReactNode } from "react"

import { formatCalendarDate } from "@/components/formatters"
import { ArticleHeader } from "@/features/docs/article-header"

import type { LegalStatus } from "./content"

/**
 * A legal page: the Terms of Service or the Privacy Policy, as one article in
 * the docs' typography (their `ArticleHeader`, and `mdx-components.tsx` for
 * the text), with the day it last changed under its title.
 *
 * While its text is a `draft` one sentence above the title says so, in the
 * reader's words, so an outline is never read as the agreement itself. The
 * page that draws it also asks not to be indexed (`documents.ts`).
 */
export function LegalPage({
  title,
  status,
  lastUpdated,
  draftNotice,
  children,
}: {
  title: string
  status: LegalStatus
  /** The day the text last changed, `YYYY-MM-DD`. */
  lastUpdated: string
  /** What a draft says of itself: "These terms are a draft…". */
  draftNotice: string
  children: ReactNode
}) {
  return (
    <article
      data-slot="legal-page"
      className="mx-auto w-full max-w-3xl min-w-0 px-4 py-10 sm:px-6 lg:py-14"
    >
      {status === "draft" ? (
        <p
          role="note"
          data-slot="legal-draft-notice"
          className="mb-8 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2.5 type-body text-foreground"
        >
          {draftNotice}
        </p>
      ) : null}
      <ArticleHeader eyebrow="Legal" title={title}>
        Last updated{" "}
        <time dateTime={lastUpdated}>{formatCalendarDate(lastUpdated)}</time>
      </ArticleHeader>
      {children}
    </article>
  )
}
