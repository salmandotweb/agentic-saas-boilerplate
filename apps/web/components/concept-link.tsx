import Link from "next/link"
import type { DocPage } from "@/features/docs/content"
import { docsPath } from "@/lib/routes"

/** Contextual help for an empty product surface, once its concept is public. */
export function ConceptLink({
  slug,
}: {
  slug: Extract<DocPage["slug"], `concepts/${string}`>
}) {
  return (
    <Link
      data-slot="concept-link"
      href={docsPath(slug)}
      className="rounded-sm type-body text-primary underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      Read the guide
    </Link>
  )
}
