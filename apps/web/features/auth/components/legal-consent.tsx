import Link from "next/link"
import { Fragment } from "react"

import type { LegalLink } from "@/features/legal/content"

const LINK_CLASS =
  "rounded-sm text-primary underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"

/**
 * What going on from an auth card agrees to (scope 01): one line that names
 * each published legal page, on every card that can make an account. That
 * is sign-up, and sign-in while it shows a provider button, so the sentence
 * says "continuing" and is true on both.
 *
 * `links` is the server's `publishedLegalLinks()`, handed down as plain
 * data. A draft is not in it, so nobody is told they agreed to an outline;
 * with none published this draws nothing, not an empty line.
 *
 * Each link opens a new tab: what the reader has typed stays in the form.
 */
export function LegalConsent({ links }: { links: readonly LegalLink[] }) {
  if (!links.length) return null
  return (
    <p data-slot="legal-consent" className="type-body text-muted-foreground">
      By continuing, you agree to the{" "}
      {links.map((link, index) => (
        <Fragment key={link.href}>
          {index > 0 ? (index === links.length - 1 ? " and " : ", ") : null}
          <Link href={link.href} target="_blank" className={LINK_CLASS}>
            {link.label}
          </Link>
        </Fragment>
      ))}
      .
    </p>
  )
}
