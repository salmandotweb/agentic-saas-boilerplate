import type { Plan } from "@acme/shared"
import type { LucideIcon } from "lucide-react"

/** A link with its words: a call to action, or an entry in a nav list. */
export type MarketingLink = {
  label: string
  href: string
}

/** One card of the landing page's feature grid. */
export type MarketingFeature = {
  title: string
  body: string
  icon: LucideIcon
}

/**
 * What the pricing page prints for a plan beside the facts it reads from the
 * plan tables. Display only: what a Workspace is charged is set in the
 * billing provider, never here.
 */
export type PlanCopy = {
  name: string
  price: string
  cadence: string
  /** Another way to pay, under the price: "or $290 per year". */
  alternative?: string
  summary: string
  cta: MarketingLink
  /** The one plan the page recommends. It holds the page's highlight button. */
  featured?: boolean
}

/** How a plan card words one limit: its unit, singular and plural, or none. */
export type LimitCopy = {
  one: string
  other: string
  unlimited: string
}

/** One line of a plan card: a limit, or a plan feature and whether it is in. */
export type PlanLine = {
  label: string
  included: boolean
}

/**
 * A plan as the pricing table draws it: its copy, then its lines, derived
 * from the shared plan tables by `plans.ts`. The three tiers are `Plan`'s,
 * so the site never invents a fourth or spells one differently.
 */
export type PricingPlan = PlanCopy & {
  id: Plan
  lines: readonly PlanLine[]
}
