import { buttonVariants } from "@acme/ui/components/button"
import { EmptyState } from "@acme/ui/components/empty-state"
import { CompassIcon } from "lucide-react"
import Link from "next/link"

import { OpenPaletteButton } from "@/components/command-palette"
import { APP_ROUTES } from "@/lib/routes"

/**
 * Anything inside the shell that is not there (scope 08: a 404 keeps the
 * shell and offers the palette): an unknown, foreign or malformed id, or a
 * path no page answers. Any item page may send a reader here, so the copy
 * names no kind of thing. The sidebar and the top bar stay on
 * screen; the way on is the palette, opened from here, or the dashboard. The
 * title is the page's `h1`: the empty state is the whole page.
 */
export default function AppNotFound() {
  return (
    <EmptyState
      icon={<CompassIcon aria-hidden />}
      headingLevel={1}
      title="Page not found"
      description="The link may be wrong, or what it pointed to was removed."
      action={
        <>
          <OpenPaletteButton />
          {/* A link, announced as one: it goes somewhere. */}
          <Link
            href={APP_ROUTES.dashboard}
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            Go to dashboard
          </Link>
        </>
      }
    />
  )
}
