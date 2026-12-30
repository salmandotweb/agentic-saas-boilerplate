import type { VariantProps } from "class-variance-authority"
import type { ComponentProps, ReactNode } from "react"

import { Card } from "@acme/ui/components/card"
import {
  Stat,
  StatDelta,
  StatFooter,
  StatLabel,
  StatSparkline,
  StatValue,
  statDeltaVariants,
} from "@acme/ui/components/stat"
import { cn } from "@acme/ui/lib/utils"

type DeltaTone = NonNullable<VariantProps<typeof statDeltaVariants>["tone"]>

/**
 * One tile in the dashboard grid — `Members`, `Active projects`, `Plan`.
 * Composes `Stat`, so a bespoke tile can drop to the parts instead of
 * fighting the props.
 */
function MetricCard({
  className,
  label,
  value,
  delta,
  deltaTone = "neutral",
  hint,
  action,
  sparkline,
  size = "default",
  children,
  ...props
}: Omit<ComponentProps<typeof Card>, "children"> & {
  label: ReactNode
  value: ReactNode
  delta?: ReactNode
  deltaTone?: DeltaTone
  /** The muted line beside the delta — what the figure counts, in words. */
  hint?: ReactNode
  action?: ReactNode
  sparkline?: ReactNode
  children?: ReactNode
}) {
  return (
    <Card
      data-slot="metric-card"
      size={size}
      className={cn("gap-0", className)}
      {...props}
    >
      <Stat className="px-(--card-spacing)">
        <div className="flex items-start justify-between gap-2">
          <StatLabel>{label}</StatLabel>
          {action && (
            <span
              data-slot="metric-card-action"
              className="-mt-1 shrink-0 text-muted-foreground"
            >
              {action}
            </span>
          )}
        </div>
        <StatValue size={size === "sm" ? "sm" : "default"}>{value}</StatValue>
        {(delta || hint) && (
          <StatFooter>
            {delta && <StatDelta tone={deltaTone}>{delta}</StatDelta>}
            {hint}
          </StatFooter>
        )}
        {sparkline && <StatSparkline>{sparkline}</StatSparkline>}
        {children}
      </Stat>
    </Card>
  )
}

/** The tile grid itself — one column on phones, four on a wide dashboard. */
function MetricCardGrid({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="metric-card-grid"
      className={cn("grid gap-4 sm:grid-cols-2 xl:grid-cols-4", className)}
      {...props}
    />
  )
}

export { MetricCard, MetricCardGrid }
