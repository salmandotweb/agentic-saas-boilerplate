import type { ReactNode } from "react"

/**
 * The head of an article in the docs' typography: a label saying where the
 * reader is, the title, and one line under it. The docs' pages and the legal
 * pages (`features/legal/legal-page.tsx`) share it, so the site keeps one
 * prose style.
 */
export function ArticleHeader({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string
  title: string
  /** The line under the title: a description, or the day it last changed. */
  children: ReactNode
}) {
  return (
    <header className="mb-8 border-b border-border pb-6">
      <p className="mb-3 type-label text-primary">{eyebrow}</p>
      <h1 className="type-h2">{title}</h1>
      <p className="mt-3 type-body text-muted-foreground">{children}</p>
    </header>
  )
}
