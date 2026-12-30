import type { ComponentProps, ReactNode } from "react"

import { cn } from "@acme/ui/lib/utils"

/**
 * A section header inside a page: a pill on the left, a hairline rule across
 * the middle, and a muted descriptor on the right.
 *
 *   ( TEAM ) ──────────────────────────────── 3 OF 5 SEATS
 */
function SectionLabel({
  className,
  children,
  description,
  pillClassName,
  ...props
}: Omit<ComponentProps<"div">, "children"> & {
  children: ReactNode
  description?: ReactNode
  pillClassName?: string
}) {
  return (
    <div
      data-slot="section-label"
      className={cn("flex w-full items-center gap-4", className)}
      {...props}
    >
      <span
        data-slot="section-label-pill"
        className={cn(
          "inline-flex h-6 shrink-0 items-center rounded-md border border-border bg-muted px-2.5 type-label text-foreground",
          pillClassName
        )}
      >
        {children}
      </span>
      <span
        data-slot="section-label-rule"
        aria-hidden="true"
        className="h-px min-w-6 flex-1 bg-border"
      />
      {description && (
        <span
          data-slot="section-label-description"
          className="shrink-0 type-label text-muted-foreground"
        >
          {description}
        </span>
      )}
    </div>
  )
}

export { SectionLabel }
