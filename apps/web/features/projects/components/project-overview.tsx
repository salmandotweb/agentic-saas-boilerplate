import type { Project } from "@acme/shared"
import { SectionLabel } from "@acme/ui/components/section-label"
import type { ReactNode } from "react"

import { humanizeState } from "@/components/formatters"
import { Timestamp } from "@/components/timestamp"

/**
 * A Project's overview (scope 03): its record, then whatever the product
 * puts on it — `children`, the panels of the resources a Project holds.
 * The template's Project holds nothing yet, so it shows the record alone
 * rather than an empty panel that nothing can fill.
 */
export function ProjectOverview({
  project,
  children,
}: {
  project: Project
  children?: ReactNode
}) {
  return (
    <div className="flex flex-col gap-10">
      <section aria-label="Details">
        <SectionLabel>Details</SectionLabel>
        <dl className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          <Detail label="Slug">
            <span className="type-code">{project.slug}</span>
          </Detail>
          <Detail label="State">{humanizeState(project.state)}</Detail>
          <Detail label="Created">
            <Timestamp iso={project.created_at} />
          </Detail>
          <Detail label="Last changed">
            <Timestamp iso={project.updated_at} />
          </Detail>
        </dl>
      </section>
      {children}
    </div>
  )
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <dt className="type-label text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  )
}
