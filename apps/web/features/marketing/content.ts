/**
 * The public site's words, in one place: this file is where a new project
 * edits what its marketing site says (scope 09) — the header, the landing
 * page, the pricing page's copy and the footer. The components beside it
 * are layout only. The pricing table's facts (seats, projects, which plan
 * has which feature) are not copy: `plans.ts` reads them from the shared
 * plan tables.
 *
 * Say only what the product does today. No invented figures, customers,
 * logos or quotes.
 */
import type { Feature, Plan, PlanLimits } from "@acme/shared"
import type { BillingInterval } from "@acme/shared/constants/enums"
import {
  APP_NAME,
  APP_TAGLINE,
  SUPPORT_EMAIL,
} from "@acme/shared/constants/app"
import {
  CreditCardIcon,
  FolderKanbanIcon,
  KeyRoundIcon,
  ScrollTextIcon,
  BrainCircuitIcon,
  UsersIcon,
} from "lucide-react"

import {
  AUTH_ROUTES,
  MARKETING_ROUTES,
  docsPath,
  signUpUrl,
} from "@/lib/routes"

import type {
  LimitCopy,
  MarketingFeature,
  MarketingLink,
  PlanCopy,
} from "./types"

/** The landing page's feature grid, which the header links to by this id. */
const FEATURES_ID = "features"
const featuresLink = `${MARKETING_ROUTES.home}#${FEATURES_ID}`

export const header = {
  nav: [
    { label: "Features", href: featuresLink },
    { label: "Pricing", href: MARKETING_ROUTES.pricing },
    { label: "Docs", href: MARKETING_ROUTES.docs },
  ] satisfies readonly MarketingLink[],
  signIn: { label: "Sign in", href: AUTH_ROUTES.signIn },
  signUp: { label: "Start free", href: AUTH_ROUTES.signUp },
  menuTitle: `Explore ${APP_NAME}`,
} as const

export const hero = {
  eyebrow: "The team workspace",
  headlineLead: "Work together",
  headlineTail: "in one place",
  lead: "Invite your team, manage projects and see who changed what.",
  primaryCta: { label: "Start free", href: AUTH_ROUTES.signUp },
  secondaryCta: { label: "Read the docs", href: MARKETING_ROUTES.docs },
  assurance: "Free plan · No credit card",
} as const

export const featureGrid = {
  id: FEATURES_ID,
  label: "Features",
  title: "Ready on day one",
  lead: "The essentials your team needs, working from the first sign-up.",
  items: [
    {
      title: "Workspaces and roles",
      body: "Invite your team and give each person the right role.",
      icon: UsersIcon,
    },
    {
      title: "Projects",
      body: "Create, rename and archive projects, and restore one when you need it.",
      icon: FolderKanbanIcon,
    },
    {
      title: "Audit log",
      body: "See who changed what and when, from invitations to deleted projects.",
      icon: ScrollTextIcon,
    },
    {
      title: "API and service tokens",
      body: "Connect scripts and tools with tokens that do only what you allow.",
      icon: KeyRoundIcon,
    },
    {
      title: "AI generations",
      body: "Ask an AI model to draft text for your team, right in the app.",
      icon: BrainCircuitIcon,
    },
    {
      title: "Plans and billing",
      body: "Start on the free plan and upgrade when your team grows.",
      icon: CreditCardIcon,
    },
  ] satisfies readonly MarketingFeature[],
} as const

export const closingCta = {
  title: "Bring your team",
  body: "Create a workspace, invite your teammates and start your first project.",
  primary: { label: "Start free", href: AUTH_ROUTES.signUp },
  secondary: { label: "See pricing", href: MARKETING_ROUTES.pricing },
} as const

export const pricingPage = {
  label: "Pricing",
  title: "Pick your plan",
  lead: "Start free, then upgrade when your team needs more room.",
  /** The badge on the featured plan's card. */
  featuredBadge: "Recommended",
  contactPrompt: "Questions about a plan?",
  contactEmail: SUPPORT_EMAIL,
} as const

/**
 * Pro's price for each way to pay, written once: the pricing card prints
 * both, and Settings → Billing offers them. Display only, as `planCopy`.
 */
const PRO_PRICE: Record<BillingInterval, string> = {
  month: "$29",
  year: "$290",
}

/**
 * Display only: what the pricing page prints for each plan. What a
 * Workspace is charged is the product's price in Dodo Payments, which the
 * API is configured with — change a price there, then here to match.
 */
export const planCopy: Record<Plan, PlanCopy> = {
  free: {
    name: "Free",
    price: "$0",
    cadence: "forever",
    summary: "For trying it out with a small team.",
    cta: { label: "Start free", href: signUpUrl() },
  },
  pro: {
    name: "Pro",
    price: PRO_PRICE.month,
    // A plan belongs to one Workspace, and the price does not grow with
    // its seats: said here, so nobody has to ask what the price is per.
    cadence: "per workspace, per month",
    alternative: `or ${PRO_PRICE.year} per year`,
    summary: "For teams that need room to grow.",
    // Straight on to checkout: sign-up carries the new owner to Billing.
    cta: { label: "Start with Pro", href: signUpUrl("/settings/billing") },
    featured: true,
  },
  enterprise: {
    name: "Enterprise",
    price: "Custom",
    cadence: "by contract",
    summary: "For larger teams that need custom terms.",
    cta: { label: "Contact us", href: `mailto:${SUPPORT_EMAIL}` },
  },
}

/**
 * Display only, as `planCopy`: the two ways to pay for Pro that Settings →
 * Billing offers the owner before the checkout. What is charged is the Dodo
 * Payments product the API sells for each interval
 * (`DODO_PAYMENTS_PRO_MONTHLY_PRODUCT_ID`, `…_ANNUAL_PRODUCT_ID`), which the
 * checkout page shows — change a price there, then here to match.
 */
export const proIntervalCopy: Record<
  BillingInterval,
  { label: string; price: string; cadence: string }
> = {
  month: { label: "Monthly", price: PRO_PRICE.month, cadence: "per month" },
  year: { label: "Yearly", price: PRO_PRICE.year, cadence: "per year" },
}

/** How a plan card words each limit the plan tables set. */
export const planLimitCopy: Record<keyof PlanLimits, LimitCopy> = {
  seats: { one: "seat", other: "seats", unlimited: "Unlimited seats" },
  projects: {
    one: "active project",
    other: "active projects",
    unlimited: "Unlimited projects",
  },
  generationsPerMonth: {
    one: "AI generation a month",
    other: "AI generations a month",
    unlimited: "Unlimited AI generations",
  },
  chatMessagesPerMonth: {
    one: "chat message a month",
    other: "chat messages a month",
    unlimited: "Unlimited chat messages",
  },
}

/** What a plan card calls each feature a plan can include. */
export const planFeatureNames: Record<Feature, string> = {
  audit_log: "Audit log",
  service_tokens: "Service tokens",
}

export const footer = {
  tagline: APP_TAGLINE,
  columns: [
    {
      title: "Product",
      links: [
        { label: "Features", href: featuresLink },
        { label: "Pricing", href: MARKETING_ROUTES.pricing },
      ],
    },
    {
      title: "Docs",
      links: [
        { label: "Overview", href: MARKETING_ROUTES.docs },
        { label: "Quickstart", href: docsPath("quickstart") },
        { label: "API reference", href: docsPath("api") },
      ],
    },
    {
      title: "Account",
      links: [
        { label: "Sign in", href: AUTH_ROUTES.signIn },
        { label: "Create an account", href: AUTH_ROUTES.signUp },
      ],
    },
  ] satisfies readonly { title: string; links: readonly MarketingLink[] }[],
  contactEmail: SUPPORT_EMAIL,
} as const
