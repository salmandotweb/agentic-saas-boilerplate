"use client"

import type { MemberRole } from "@acme/shared"
import type { CountedLimit, PlanLimitReached } from "@acme/shared/types/problem"
import { buttonVariants } from "@acme/ui/components/button"
import Link from "next/link"

import { humanizeState } from "@/components/formatters"
import { useActiveRole } from "@/hooks/use-session"
import { roleAllows, whoMay } from "@/lib/roles"
import { SETTINGS_ROUTES } from "@/lib/routes"

/** How the notice names each limit after its number. */
const NOUNS: Readonly<Record<CountedLimit, string>> = {
  seats: "seats",
  projects: "active projects",
  generationsPerMonth: "AI generations this month",
  chatMessagesPerMonth: "chat messages this month",
}

const TITLES: Readonly<Record<CountedLimit, string>> = {
  seats: "Seat limit reached",
  projects: "Project limit reached",
  generationsPerMonth: "Monthly AI limit reached",
  chatMessagesPerMonth: "Monthly chat limit reached",
}

/**
 * A `403 plan_limit_reached`, inline where the action was refused (scope 06
 * § UI: the New project button, the invite dialog, the AI composer; never a
 * modal). It names the limit, how much of it is held and the plan that lifts
 * it, all from the problem's own members (`planLimitOf`), so the web knows no
 * plan's numbers. Each line has one job and stays short enough for a phone:
 * the count, `remedy` — what the reader can do here without upgrading — and
 * the way to the plan that lifts the limit.
 *
 * That way is the reader's own when they may manage billing: `See plans`,
 * to Settings → Billing, as `PlanFeatureNotice` offers it. Anyone else is
 * told whom to ask. `role` is the reader's in the active Workspace and comes
 * from the session; the gallery, which has none, passes it.
 */
export function PlanLimitNotice({
  limit,
  remedy,
  role,
}: {
  limit: PlanLimitReached
  remedy?: string
  /** The reader's role; the session's when left out. */
  role?: MemberRole | null
}) {
  const sessionRole = useActiveRole()
  const reader = role === undefined ? sessionRole : role
  const { key, value } = limit.limit
  const plan = limit.upgrade_path ? humanizeState(limit.upgrade_path) : null
  const canUpgrade = reader !== null && roleAllows(reader, "manageBilling")
  return (
    <div
      role="alert"
      data-slot="plan-limit-notice"
      className="flex flex-col items-start gap-1.5 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2.5"
    >
      <p className="text-sm font-medium text-foreground">{TITLES[key]}</p>
      <p className="type-label text-muted-foreground">
        <span data-numeric>
          {limit.current} of {value}
        </span>{" "}
        {NOUNS[key]}
      </p>
      {remedy ? <p className="type-body text-foreground">{remedy}</p> : null}
      {plan ? (
        <p className="type-body text-muted-foreground">
          {plan} lifts this limit.
          {reader !== null && !canUpgrade
            ? ` Ask ${whoMay("manageBilling")} to upgrade this workspace.`
            : null}
        </p>
      ) : null}
      {plan && canUpgrade ? (
        // A link, announced as one: it goes somewhere.
        <Link
          href={SETTINGS_ROUTES.billing}
          className={buttonVariants({
            variant: "outline",
            size: "sm",
            className: "mt-1",
          })}
        >
          See plans
        </Link>
      ) : null}
    </div>
  )
}
