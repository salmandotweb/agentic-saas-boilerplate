import type { ComponentProps, ReactNode } from "react"

import { cn } from "@acme/ui/lib/utils"

/**
 * The header every workspace page opens with: an optional mono eyebrow, the
 * title, an optional line of description, and a right-aligned action slot that
 * drops below the title on narrow screens.
 */
function PageHeader({
  className,
  eyebrow,
  title,
  description,
  actions,
  children,
  ...props
}: Omit<ComponentProps<"div">, "title"> & {
  eyebrow?: ReactNode
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div
      data-slot="page-header"
      className={cn(
        "flex flex-col gap-4 border-b border-border pb-6 sm:flex-row sm:items-end sm:justify-between",
        className
      )}
      {...props}
    >
      <div className="flex min-w-0 flex-col gap-2">
        {eyebrow && (
          <span
            data-slot="page-header-eyebrow"
            className="type-label text-muted-foreground"
          >
            {eyebrow}
          </span>
        )}
        <h1 data-slot="page-header-title" className="type-h2 text-foreground">
          {title}
        </h1>
        {description && (
          <p
            data-slot="page-header-description"
            className="max-w-2xl type-body text-muted-foreground"
          >
            {description}
          </p>
        )}
        {children}
      </div>
      {actions && (
        <div
          data-slot="page-header-actions"
          className="flex shrink-0 flex-wrap items-center gap-2"
        >
          {actions}
        </div>
      )}
    </div>
  )
}

export { PageHeader }
