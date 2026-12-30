import type { Plan, PlanLimits } from "@acme/shared"
// The public pricing page reads the plan tables (scope 09): a static page, so
// it prints them at build time, for display only — one of the two
// `PLAN_NAMERS` in eslint.config.js. The API enforces them, and a signed-in
// screen reads its Workspace's limits from the session envelope instead
// (architecture 05).
import {
  FEATURES,
  PLAN_LIMITS,
  PLAN_ORDER,
  hasFeature,
} from "@acme/shared/constants/plans"
import { formatCount } from "@acme/ui/lib/format"

import { planCopy, planFeatureNames, planLimitCopy } from "./content"
import type { PlanLine, PricingPlan } from "./types"

function limitLine(key: keyof PlanLimits, limit: number | null): PlanLine {
  const copy = planLimitCopy[key]
  const label =
    limit === null
      ? copy.unlimited
      : `${formatCount(limit)} ${limit === 1 ? copy.one : copy.other}`
  return { label, included: true }
}

function linesOf(plan: Plan): PlanLine[] {
  const limits = PLAN_LIMITS[plan]
  const keys = Object.keys(limits) as (keyof PlanLimits)[]
  return [
    ...keys.map((key) => limitLine(key, limits[key])),
    ...FEATURES.map((feature) => ({
      label: planFeatureNames[feature],
      included: hasFeature(plan, feature),
    })),
  ]
}

/**
 * Every plan in upgrade order, as the pricing table draws it: the display
 * copy from `content.ts`, then a line per limit and a line per feature,
 * read from the shared plan tables. Nothing here restates a plan fact, so
 * a limit changed in `packages/shared` changes the page with it.
 */
export const PRICING_PLANS: readonly PricingPlan[] = PLAN_ORDER.map((plan) => ({
  id: plan,
  ...planCopy[plan],
  lines: linesOf(plan),
}))
