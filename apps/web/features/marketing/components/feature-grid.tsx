import { Card, CardDescription, CardHeader } from "@acme/ui/components/card"
import { SectionLabel } from "@acme/ui/components/section-label"

import { featureGrid } from "../content"

/**
 * What a team gets from the first sign-up, one card per feature. Each card
 * names something the product does today; a feature joins the grid in the
 * change that ships it (scope 09).
 */
export function FeatureGrid() {
  const titleId = `${featureGrid.id}-title`
  return (
    <section
      id={featureGrid.id}
      aria-labelledby={titleId}
      // Clear of the sticky header when the nav's link scrolls here.
      className="scroll-mt-16 border-b border-border"
    >
      <div className="mx-auto w-full max-w-7xl px-4 py-20 sm:px-6 md:py-28">
        <SectionLabel>{featureGrid.label}</SectionLabel>

        <div className="mt-6 max-w-2xl">
          <h2 id={titleId} className="type-h1 text-balance">
            {featureGrid.title}
          </h2>
          <p className="mt-5 type-body-lg text-pretty text-muted-foreground">
            {featureGrid.lead}
          </p>
        </div>

        <ul className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {featureGrid.items.map((item) => (
            <li key={item.title}>
              <Card className="h-full">
                <CardHeader>
                  <span className="grid size-9 place-items-center rounded-lg bg-accent text-primary">
                    <item.icon aria-hidden className="size-4.5" />
                  </span>
                  <h3 className="mt-3 type-h4">{item.title}</h3>
                  <CardDescription>{item.body}</CardDescription>
                </CardHeader>
              </Card>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
