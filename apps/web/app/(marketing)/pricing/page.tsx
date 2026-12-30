import { SectionLabel } from "@acme/ui/components/section-label"
import type { Metadata } from "next"

import { PricingTable } from "@/features/marketing/components/pricing-table"
import { pricingPage } from "@/features/marketing/content"
import { PRICING_PLANS } from "@/features/marketing/plans"
import { MARKETING_ROUTES } from "@/lib/routes"

export const metadata: Metadata = {
  title: "Pricing",
  description: pricingPage.lead,
  alternates: { canonical: MARKETING_ROUTES.pricing },
}

export default function PricingPage() {
  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-20 sm:px-6 md:py-28">
      <SectionLabel>{pricingPage.label}</SectionLabel>

      <div className="mt-6 max-w-2xl">
        <h1 className="type-h1 text-balance">{pricingPage.title}</h1>
        <p className="mt-5 type-body-lg text-pretty text-muted-foreground">
          {pricingPage.lead}
        </p>
      </div>

      <div className="mt-14">
        <PricingTable plans={PRICING_PLANS} />
      </div>

      <p className="mt-10 type-body text-muted-foreground">
        {pricingPage.contactPrompt}{" "}
        <a
          href={`mailto:${pricingPage.contactEmail}`}
          className="rounded-sm text-primary underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {pricingPage.contactEmail}
        </a>
      </p>
    </div>
  )
}
