import { APP_NAME } from "@acme/shared/constants/app"
import { Brand } from "@acme/ui/components/brand"
import Link from "next/link"

import type { LegalLink } from "@/features/legal/content"
import { footer } from "@/features/marketing/content"

const QUIET_LINK_CLASS =
  "rounded-sm type-label text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"

/**
 * Public site footer: the same links on every public page, then the
 * copyright and support. `legalLinks` is the server's read of the published
 * legal pages (`publishedLegalLinks`): each is linked beside the copyright,
 * and while none is published there is no legal nav and the bar is the
 * copyright and support alone, so the footer never leads to a draft.
 */
export function MarketingFooter({
  legalLinks,
}: {
  legalLinks: readonly LegalLink[]
}) {
  const copyright = (
    <p className="type-label text-muted-foreground">
      © {new Date().getFullYear()} {APP_NAME}
    </p>
  )
  return (
    <footer className="border-t border-border bg-muted/30">
      <div className="mx-auto w-full max-w-7xl px-4 py-14 sm:px-6">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-[1.5fr_repeat(3,1fr)]">
          <div className="max-w-xs">
            <Brand />
            <p className="mt-4 type-body text-muted-foreground">
              {footer.tagline}
            </p>
          </div>

          {footer.columns.map((column) => (
            <nav key={column.title} aria-label={column.title}>
              <h2 className="type-label text-muted-foreground">
                {column.title}
              </h2>
              <ul className="mt-4 flex flex-col gap-2.5">
                {column.links.map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      className="text-sm text-muted-foreground transition-colors hover:text-foreground"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        <div className="mt-12 flex flex-col gap-3 border-t border-border pt-6 sm:flex-row sm:items-center sm:justify-between">
          {legalLinks.length ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-6">
              {copyright}
              <nav aria-label="Legal">
                <ul className="flex flex-wrap gap-x-6 gap-y-2">
                  {legalLinks.map((link) => (
                    <li key={link.href}>
                      <Link href={link.href} className={QUIET_LINK_CLASS}>
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
            </div>
          ) : (
            copyright
          )}
          <a
            href={`mailto:${footer.contactEmail}`}
            className={QUIET_LINK_CLASS}
          >
            {footer.contactEmail}
          </a>
        </div>
      </div>
    </footer>
  )
}
