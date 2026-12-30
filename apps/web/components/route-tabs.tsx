"use client"

import { cn } from "@acme/ui/lib/utils"
import Link from "next/link"
import { usePathname } from "next/navigation"

export type RouteTab = { href: string; label: string }

/**
 * A page's own tab row, bound to routes (scope 02 § Design reference): the
 * `line` look of `@acme/ui`'s `Tabs` — quiet labels, a 2px ink
 * underline on the divider under the current one — but each tab a link, so
 * a tab is a URL that survives a reload and a shared link. A tab whose route
 * has not shipped is not rendered (scope 02), so none of them 404s.
 */
export function RouteTabs({
  label,
  tabs,
  currentHref,
  className,
}: {
  /** What the row switches between: "Settings", "Project". */
  label: string
  tabs: readonly RouteTab[]
  /**
   * The current tab's href, for tabs that differ by their query — the
   * Projects list's `?state=` — where the path alone cannot tell.
   */
  currentHref?: string
  className?: string
}) {
  const pathname = usePathname()

  return (
    <nav aria-label={label} className={cn("border-b border-border", className)}>
      {/* The underline hangs 1px below its tab to sit on the nav's divider.
          The row's 1px padding keeps it inside the scroll box — else an
          overflow-x row grows a vertical scrollbar for one pixel — and the
          matching negative margin puts the divider back under it. */}
      <ul className="-mb-px flex gap-5 overflow-x-auto overflow-y-hidden pb-px">
        {tabs.map((tab) => {
          const current = (currentHref ?? pathname) === tab.href
          return (
            <li key={tab.href} className="shrink-0">
              <Link
                href={tab.href}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "relative inline-flex h-9 items-center px-0.5 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  "after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:bg-primary after:opacity-0 after:transition-opacity",
                  current
                    ? "text-primary after:opacity-100"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {tab.label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
