import { Badge } from "@acme/ui/components/badge"
import { Button } from "@acme/ui/components/button"
import { ArrowRightIcon } from "lucide-react"
import Link from "next/link"

import { hero } from "../content"

/**
 * The duotone hero: charcoal surface, brand glow, and a two-tone headline
 * whose second half drops to muted, so it reads as the promise rather than
 * the shout. Its primary CTA is the landing page's one highlight button
 * (scope 09).
 *
 * The `dark` class scopes the dark palette to this section in both themes —
 * descendants resolve the `.dark` token block from `globals.css`.
 */
export function Hero() {
  return (
    <section
      aria-labelledby="hero-title"
      className="dark relative isolate overflow-hidden border-b border-border"
    >
      <div className="relative bg-background text-foreground">
        <div aria-hidden className="absolute inset-0 bg-glow" />
        <div aria-hidden className="absolute inset-0 bg-dots opacity-40" />

        <div className="relative mx-auto w-full max-w-7xl px-4 py-24 sm:px-6 md:py-32">
          <div className="mx-auto max-w-3xl text-center">
            <Badge variant="eyebrow">{hero.eyebrow}</Badge>

            <h1 id="hero-title" className="mt-6 type-display text-balance">
              {hero.headlineLead}{" "}
              <span className="text-muted-foreground">{hero.headlineTail}</span>
            </h1>

            <p className="mx-auto mt-6 max-w-2xl type-body-lg text-pretty text-muted-foreground">
              {hero.lead}
            </p>

            <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Button
                variant="cta-highlight"
                size="lg"
                render={<Link href={hero.primaryCta.href} />}
              >
                {hero.primaryCta.label}
                <ArrowRightIcon aria-hidden data-icon="inline-end" />
              </Button>
              <Button
                variant="cta-outline"
                size="lg"
                render={<Link href={hero.secondaryCta.href} />}
              >
                {hero.secondaryCta.label}
              </Button>
            </div>

            <p className="mt-6 type-label text-muted-foreground">
              {hero.assurance}
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}
