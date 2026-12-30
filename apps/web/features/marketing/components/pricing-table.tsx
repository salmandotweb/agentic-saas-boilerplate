import { Badge } from "@acme/ui/components/badge"
import { Button } from "@acme/ui/components/button"
import { cn } from "@acme/ui/lib/utils"
import { CheckIcon, MinusIcon } from "lucide-react"
import Link from "next/link"

import { pricingPage } from "../content"
import type { PlanLine, PricingPlan } from "../types"

/**
 * Three plans, no comparison matrix and no crossed-out anchor price. Every
 * card lists the same lines in the same order — its limits, then each plan
 * feature, in or out — so the cards read across as the comparison. The
 * featured plan is marked once, and its button is the page's one highlight
 * (scope 09).
 */
export function PricingTable({ plans }: { plans: readonly PricingPlan[] }) {
  return (
    <ul className="grid gap-5 lg:grid-cols-3">
      {plans.map((plan) => (
        <li key={plan.id}>
          <PlanCard plan={plan} />
        </li>
      ))}
    </ul>
  )
}

function PlanCard({ plan }: { plan: PricingPlan }) {
  const titleId = `plan-${plan.id}`
  // A plan's CTA is a page of ours, or a mail to sales.
  const target = plan.cta.href.startsWith("/") ? (
    <Link href={plan.cta.href} />
  ) : (
    <a href={plan.cta.href} />
  )

  return (
    <article
      aria-labelledby={titleId}
      className={cn(
        "flex h-full flex-col rounded-xl border bg-card p-6",
        plan.featured ? "border-primary shadow-sm" : "border-border"
      )}
    >
      <header className="flex items-center gap-3">
        <h2 id={titleId} className="type-h3">
          {plan.name}
        </h2>
        {plan.featured ? (
          <Badge variant="eyebrow">{pricingPage.featuredBadge}</Badge>
        ) : null}
      </header>

      {/* The cadence drops under the price before it breaks in two. */}
      <p className="mt-5 flex flex-wrap items-baseline gap-x-2">
        <span data-numeric className="type-h1">
          {plan.price}
        </span>
        <span className="type-label text-muted-foreground">{plan.cadence}</span>
      </p>
      {/* The other way to pay. Every card keeps the line, so the lists
          below stay level across the three. */}
      <p
        aria-hidden={plan.alternative ? undefined : true}
        className="mt-1 type-body text-muted-foreground"
      >
        {plan.alternative ?? "\u00a0"}
      </p>

      <p className="mt-4 type-body text-muted-foreground">{plan.summary}</p>

      <ul className="mt-6 flex flex-1 flex-col gap-3">
        {plan.lines.map((line) => (
          <PlanLineItem key={line.label} line={line} />
        ))}
      </ul>

      <Button
        variant={plan.featured ? "highlight" : "outline"}
        size="lg"
        className="mt-8 w-full"
        render={target}
      >
        {plan.cta.label}
      </Button>
    </article>
  )
}

function PlanLineItem({ line }: { line: PlanLine }) {
  return (
    <li
      data-included={line.included}
      className={cn(
        "flex gap-2.5 type-body",
        !line.included && "text-muted-foreground"
      )}
    >
      {line.included ? (
        <CheckIcon
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-primary"
        />
      ) : (
        <MinusIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
      )}
      <span>
        {line.label}
        {line.included ? null : (
          <span className="sr-only"> (not included)</span>
        )}
      </span>
    </li>
  )
}
