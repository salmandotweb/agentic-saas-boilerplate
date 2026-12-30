import { cn } from "@acme/ui/lib/utils"
import type { ReactNode } from "react"

import type { LegalLink } from "@/features/legal/content"

import { MarketingFooter } from "./marketing-footer"
import { MarketingHeader } from "./marketing-header"

/**
 * The public site's frame: the header, the page in the `main` landmark, the
 * footer, and a skip link past the header. The site's layout draws it around
 * every page of its group, and the root 404 draws it itself, since an address
 * that matches no page is answered above every layout.
 *
 * `as="div"` is for a specimen inside another page, which has a `main` of its
 * own: no second landmark, and no skip link to one.
 *
 * `legalLinks` is for the footer: whoever draws the frame reads the
 * published legal pages on the server and hands them in.
 */
export function MarketingFrame({
  as: Content = "main",
  className,
  legalLinks,
  children,
}: {
  as?: "main" | "div"
  className?: string
  legalLinks: readonly LegalLink[]
  children: ReactNode
}) {
  const page = Content === "main"
  return (
    <div
      data-slot="marketing-frame"
      className={cn("flex min-h-svh flex-col bg-background", className)}
    >
      {page && (
        <a
          href="#main"
          className="sr-only z-50 rounded-lg bg-background p-3 text-primary focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        >
          Skip to content
        </a>
      )}
      <MarketingHeader />
      <Content id={page ? "main" : undefined} className="flex-1">
        {children}
      </Content>
      <MarketingFooter legalLinks={legalLinks} />
    </div>
  )
}
