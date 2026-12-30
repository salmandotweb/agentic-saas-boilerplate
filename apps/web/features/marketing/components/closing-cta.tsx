import { Button } from "@acme/ui/components/button"
import { ArrowRightIcon } from "lucide-react"
import Link from "next/link"

import { closingCta } from "../content"

export function ClosingCta() {
  return (
    <section
      aria-labelledby="closing-title"
      className="relative isolate overflow-hidden"
    >
      <div aria-hidden className="absolute inset-0 bg-glow opacity-70" />
      <div className="relative mx-auto w-full max-w-3xl px-4 py-24 text-center sm:px-6 md:py-32">
        <h2 id="closing-title" className="type-h1 text-balance">
          {closingCta.title}
        </h2>
        <p className="mx-auto mt-5 max-w-xl type-body-lg text-pretty text-muted-foreground">
          {closingCta.body}
        </p>
        <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
          {/* Ink `cta`: the hero's is the page's one highlight button
              (scope 09). */}
          <Button
            variant="cta"
            size="lg"
            render={<Link href={closingCta.primary.href} />}
          >
            {closingCta.primary.label}
            <ArrowRightIcon aria-hidden data-icon="inline-end" />
          </Button>
          <Button
            variant="cta-outline"
            size="lg"
            render={<Link href={closingCta.secondary.href} />}
          >
            {closingCta.secondary.label}
          </Button>
        </div>
      </div>
    </section>
  )
}
