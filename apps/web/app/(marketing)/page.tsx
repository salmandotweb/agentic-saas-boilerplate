import { APP_NAME } from "@acme/shared/constants/app"
import type { Metadata } from "next"

import { ClosingCta } from "@/features/marketing/components/closing-cta"
import { FeatureGrid } from "@/features/marketing/components/feature-grid"
import { Hero } from "@/features/marketing/components/hero"
import { hero } from "@/features/marketing/content"
import { MARKETING_ROUTES } from "@/lib/routes"

export const metadata: Metadata = {
  // The root layout's template would repeat the brand on the landing page.
  title: {
    absolute: `${APP_NAME} — ${hero.headlineLead} ${hero.headlineTail}`,
  },
  description: hero.lead,
  alternates: { canonical: MARKETING_ROUTES.home },
}

export default function LandingPage() {
  return (
    <>
      <Hero />
      <FeatureGrid />
      <ClosingCta />
    </>
  )
}
