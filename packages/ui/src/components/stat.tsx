import { cva, type VariantProps } from "class-variance-authority"
import type { ComponentProps } from "react"

import { cn } from "@acme/ui/lib/utils"

/**
 * The dashboard metric block:
 *   ACTIVE PROJECTS       ← StatLabel (mono, tracked, uppercase)
 *   1,284                 ← StatValue (type-metric, tabular)
 *   +18.6% vs last week   ← StatDelta (tinted chip)
 *   ▁▂▃▅▇                 ← StatSparkline (optional slot)
 */
function Stat({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="stat"
      className={cn("flex min-w-0 flex-col gap-2", className)}
      {...props}
    />
  )
}

function StatLabel({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="stat-label"
      className={cn("type-label text-muted-foreground", className)}
      {...props}
    />
  )
}

const statValueVariants = cva("text-foreground", {
  variants: {
    size: {
      /** The hero figure — a count, a total, a rate. */
      default: "type-metric",
      /** Dense tiles and table summaries. */
      sm: "font-heading text-2xl leading-none font-medium tracking-tight",
      /** Marketing proof points. */
      lg: "font-heading text-5xl leading-none font-medium tracking-display",
    },
  },
  defaultVariants: {
    size: "default",
  },
})

function StatValue({
  className,
  size = "default",
  ...props
}: ComponentProps<"div"> & VariantProps<typeof statValueVariants>) {
  return (
    <div
      data-slot="stat-value"
      data-size={size}
      data-numeric=""
      className={cn(statValueVariants({ size }), className)}
      {...props}
    />
  )
}

const statDeltaVariants = cva(
  "inline-flex h-5 w-fit items-center gap-1 rounded-md px-1.5 text-xs font-medium [&>svg]:size-3",
  {
    variants: {
      tone: {
        positive: "bg-success/10 text-success dark:bg-success/15",
        negative: "bg-destructive/10 text-destructive dark:bg-destructive/20",
        neutral: "bg-muted text-muted-foreground",
      },
    },
    defaultVariants: {
      tone: "neutral",
    },
  }
)

function StatDelta({
  className,
  tone = "neutral",
  ...props
}: ComponentProps<"div"> & VariantProps<typeof statDeltaVariants>) {
  return (
    <div
      data-slot="stat-delta"
      data-tone={tone}
      data-numeric=""
      className={cn(statDeltaVariants({ tone }), className)}
      {...props}
    />
  )
}

/** Row under the figure: the delta chip plus an optional muted caption. */
function StatFooter({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="stat-footer"
      className={cn(
        "flex items-center gap-2 text-xs text-muted-foreground",
        className
      )}
      {...props}
    />
  )
}

/** Slot for a sparkline or bar strip; keeps every tile the same height. */
function StatSparkline({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="stat-sparkline"
      aria-hidden="true"
      className={cn(
        "flex h-10 w-full items-end gap-0.5 text-primary [&>svg]:h-full [&>svg]:w-full",
        className
      )}
      {...props}
    />
  )
}

export {
  Stat,
  StatLabel,
  StatValue,
  StatDelta,
  StatFooter,
  StatSparkline,
  statValueVariants,
  statDeltaVariants,
}
