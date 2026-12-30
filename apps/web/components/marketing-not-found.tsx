import { buttonVariants } from "@acme/ui/components/button"
import { EmptyState } from "@acme/ui/components/empty-state"
import { CompassIcon } from "lucide-react"
import Link from "next/link"

import { MARKETING_ROUTES } from "@/lib/routes"

/**
 * A page of the public site that is not there — a docs page that moved, a
 * link with a typo in it — drawn between the site's header and footer, so
 * the navigation is still on screen: by `RootNotFound` for an address no page
 * matches, and by `(marketing)/not-found.tsx` inside the site's layout. The
 * ways on are the two a reader of the site came for: the docs, and home.
 *
 * The frame around it owns `<main>`, so this is a plain block in it; the
 * title is the page's `h1`, since the empty state is the whole page.
 */
export function MarketingNotFound() {
  return (
    <div
      data-slot="marketing-not-found"
      className="mx-auto w-full max-w-3xl px-4 py-20 sm:px-6 md:py-28"
    >
      <EmptyState
        icon={<CompassIcon aria-hidden />}
        headingLevel={1}
        title="Page not found"
        description="The link may be wrong, or the page was moved."
        action={
          <>
            {/* Links, announced as links: each goes somewhere. */}
            <Link
              href={MARKETING_ROUTES.docs}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Browse the docs
            </Link>
            <Link
              href={MARKETING_ROUTES.home}
              className={buttonVariants({ variant: "ghost", size: "sm" })}
            >
              Back to home
            </Link>
          </>
        }
      />
    </div>
  )
}
