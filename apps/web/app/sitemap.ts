import type { MetadataRoute } from "next"
import { DOC_PAGES } from "@/features/docs/content"
import { publishedLegalPaths } from "@/features/legal/documents"
import { env } from "@/lib/env"
import { MARKETING_ROUTES, docsPath } from "@/lib/routes"

export default function sitemap(): MetadataRoute.Sitemap {
  const paths = new Set([
    ...Object.values(MARKETING_ROUTES),
    ...DOC_PAGES.map((page) => docsPath(page.slug)),
    // The Terms and the Privacy Policy once their text is published: a draft
    // is not listed, and its page asks not to be indexed (scope 09).
    ...publishedLegalPaths(),
  ])
  return [...paths].map((path) => ({
    url: new URL(path, env.NEXT_PUBLIC_SITE_URL).href,
  }))
}
