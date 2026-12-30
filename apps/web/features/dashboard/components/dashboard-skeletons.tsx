import { Card } from "@acme/ui/components/card"
import { MetricCardGrid } from "@acme/ui/components/metric-card"
import { SectionLabel } from "@acme/ui/components/section-label"
import { Skeleton } from "@acme/ui/components/skeleton"
import { Stat } from "@acme/ui/components/stat"

/**
 * The dashboard's streamed panels while they read (scope 08: panel
 * skeletons at final size). Each is a busy region with a polite status and
 * the block structure its panel lands in, so nothing below it moves.
 */

const FIGURES = ["members", "projects", "plan"] as const

/** How many rows the Recent projects placeholder draws. */
const ROWS = 3

/** The three figures, each in a tile built like a `MetricCard`. */
export function OverviewPanelSkeleton() {
  return (
    <div aria-busy="true" data-slot="overview-skeleton">
      <span role="status" className="sr-only">
        Loading the overview
      </span>
      <MetricCardGrid className="lg:grid-cols-3 xl:grid-cols-3">
        {FIGURES.map((figure) => (
          <Card key={figure} className="gap-0">
            <Stat className="px-(--card-spacing)">
              <div className="flex h-4 items-center">
                <Skeleton className="h-3 w-24" />
              </div>
              <Skeleton className="h-12 w-16" />
              <div className="flex h-4 items-center">
                <Skeleton className="h-3 w-40 max-w-full" />
              </div>
            </Stat>
          </Card>
        ))}
      </MetricCardGrid>
    </div>
  )
}

/** The section's label over rows at a listed Project's height. */
export function RecentProjectsSkeleton() {
  return (
    <section
      aria-busy="true"
      aria-label="Recent projects"
      data-slot="recent-projects-skeleton"
    >
      <span role="status" className="sr-only">
        Loading recent projects
      </span>
      <SectionLabel>Recent projects</SectionLabel>
      <ul className="mt-5 divide-y divide-border rounded-lg border border-border bg-card">
        {Array.from({ length: ROWS }, (_, row) => (
          <li
            key={row}
            className="flex items-center justify-between gap-4 px-4 py-3"
          >
            <div className="flex h-5 min-w-0 items-center gap-2.5">
              <Skeleton className="size-4 shrink-0" />
              <Skeleton className="h-3.5 w-48 max-w-full" />
            </div>
            <Skeleton className="h-3 w-16 shrink-0" />
          </li>
        ))}
      </ul>
    </section>
  )
}
