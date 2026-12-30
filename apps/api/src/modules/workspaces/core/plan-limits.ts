import { PLAN, type Plan } from "@acme/shared/constants/enums"
import { PLAN_LIMITS, withinLimit } from "@acme/shared/constants/plans"
import type { CountedLimit } from "@acme/shared/types/problem"

/**
 * The plan side of a counted limit (scope 06), as pure data: the plan's value
 * for a limit, the plan that lifts it and the sentence the refusal reads as.
 * `WorkspacesService.assertWithinPlan` takes the lock and counts; this
 * decides.
 */

/**
 * The counted limits, refused one past the plan's value: on what a Workspace
 * holds — Members and invitations, active Projects — with `current` how many
 * it holds, and on what it uses in a calendar month (UTC) — AI generations
 * started (scope 07), chat replies started (scope 11) — with `current` how
 * many it has used this month.
 */
export type HeldLimit = CountedLimit

/** How a refusal names each limit, after its number. */
const NOUNS: Record<HeldLimit, string> = {
  seats: "seats (members plus open invitations)",
  projects: "active projects",
  generationsPerMonth: "AI generations a month",
  chatMessagesPerMonth: "chat messages a month",
}

/**
 * How a refusal states the count, after "this workspace": what it holds now,
 * or what it has used of a monthly allowance, which the new month resets.
 */
const COUNTS: Record<HeldLimit, (current: number) => string> = {
  seats: (current) => `has ${current}`,
  projects: (current) => `has ${current}`,
  generationsPerMonth: (current) => `has used ${current} this month`,
  chatMessagesPerMonth: (current) => `has used ${current} this month`,
}

/**
 * `workspaces.plan` is `text`, so a value outside `PLAN` can only be a fault.
 * It reads as `free`, the lowest plan, so a fault never grants more.
 */
export function planOf(value: string): Plan {
  return (PLAN as readonly string[]).includes(value) ? (value as Plan) : "free"
}

/** The plan's value for a counted limit; null is unlimited. */
export function limitOf(plan: Plan, key: CountedLimit): number | null {
  return PLAN_LIMITS[plan][key]
}

/**
 * The plan that lifts a held limit: the first above `plan`, in `PLAN` order,
 * on which one more than `current` fits, so a plan that is merely higher is
 * passed over. Null when none does.
 */
export function upgradeFor(
  plan: Plan,
  key: HeldLimit,
  current: number
): Plan | null {
  const higher = PLAN.slice(PLAN.indexOf(plan) + 1)
  return (
    higher.find((candidate) =>
      withinLimit(PLAN_LIMITS[candidate][key], current)
    ) ?? null
  )
}

/** The refusal's `detail`, written for the person who pressed the button. */
export function planLimitDetail(
  plan: Plan,
  key: HeldLimit,
  value: number,
  current: number,
  upgradePath: Plan | null
): string {
  const held = `The ${titleOf(plan)} plan includes ${value} ${NOUNS[key]}, and this workspace ${COUNTS[key](current)}.`
  return upgradePath
    ? `${held} Upgrade to ${titleOf(upgradePath)} for more.`
    : held
}

function titleOf(plan: Plan): string {
  return plan.charAt(0).toUpperCase() + plan.slice(1)
}
