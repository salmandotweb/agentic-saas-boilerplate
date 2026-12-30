import type { LegalLink } from "@/features/legal/content"

import { MarketingFrame } from "./marketing-frame"
import { MarketingNotFound } from "./marketing-not-found"

/**
 * The 404 for an address no page matches, `app/not-found.tsx`. Next answers
 * it above every layout — a mistyped docs address too, since the docs' pages
 * are fixed at build — so it brings the public site's frame with it: whoever
 * followed a wrong link still has the header and the footer to go on from,
 * around the same "Page not found" the site's own 404 draws.
 *
 * A page of its own there, so its frame holds the `<main>` landmark; the
 * gallery shows it `as="div"` inside its own `<main>`.
 */
export function RootNotFound({
  as,
  className,
  legalLinks,
}: {
  as?: "main" | "div"
  className?: string
  /** The published legal pages, for the footer: `app/not-found.tsx` reads them. */
  legalLinks: readonly LegalLink[]
}) {
  return (
    <MarketingFrame as={as} className={className} legalLinks={legalLinks}>
      <MarketingNotFound />
    </MarketingFrame>
  )
}
