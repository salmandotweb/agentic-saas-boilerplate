import type { ComponentProps, ReactNode } from "react"

import { cn } from "@acme/ui/lib/utils"

/** The heading levels an empty state's title can take. */
type EmptyStateHeadingLevel = 1 | 2 | 3 | 4 | 5 | 6

const HEADING_TAGS = {
  1: "h1",
  2: "h2",
  3: "h3",
  4: "h4",
  5: "h5",
  6: "h6",
} as const satisfies Record<EmptyStateHeadingLevel, string>

/**
 * The zero state for a list, a table or a panel. Sits on the dot grid so an
 * empty region still reads as a surface rather than a failure.
 *
 * Its title is a paragraph inside a page that has its own heading. Where the
 * empty state is the page itself — the in-shell 404 — `headingLevel` makes the
 * title that heading (`1` for the page's `h1`), drawn the same.
 */
function EmptyState({
  className,
  icon,
  title,
  description,
  action,
  headingLevel,
  children,
  ...props
}: Omit<ComponentProps<"div">, "title"> & {
  icon?: ReactNode
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  /** Render the title as `h1`–`h6` rather than a paragraph. */
  headingLevel?: EmptyStateHeadingLevel
}) {
  const Title = headingLevel ? HEADING_TAGS[headingLevel] : "p"
  return (
    <div
      data-slot="empty-state"
      className={cn(
        "flex w-full flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border bg-dots px-6 py-14 text-center",
        className
      )}
      {...props}
    >
      {icon && (
        <div
          data-slot="empty-state-icon"
          aria-hidden="true"
          className="flex size-10 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground [&>svg]:size-5"
        >
          {icon}
        </div>
      )}
      <div className="flex flex-col gap-1">
        <Title
          data-slot="empty-state-title"
          className="font-heading text-sm font-semibold tracking-tight text-foreground"
        >
          {title}
        </Title>
        {description && (
          <p
            data-slot="empty-state-description"
            className="max-w-sm type-body text-muted-foreground"
          >
            {description}
          </p>
        )}
      </div>
      {action && (
        <div
          data-slot="empty-state-action"
          className="mt-1 flex flex-wrap items-center justify-center gap-2"
        >
          {action}
        </div>
      )}
      {children}
    </div>
  )
}

export { EmptyState, type EmptyStateHeadingLevel }
