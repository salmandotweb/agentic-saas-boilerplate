import type { __Pascal__ } from "@acme/shared/schemas"
import { SectionLabel } from "@acme/ui/components/section-label"
import type { ReactNode } from "react"

import { Timestamp } from "@/components/timestamp"

/**
 * A __human__'s record: when it was created and last changed. Add a detail
 * here for each column the __human__ grows.
 */
export function __Pascal__Details({ __camel__ }: { __camel__: __Pascal__ }) {
  return (
    <section aria-label="Details">
      <SectionLabel>Details</SectionLabel>
      <dl className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        <Detail label="Created">
          <Timestamp iso={__camel__.created_at} />
        </Detail>
        <Detail label="Last changed">
          <Timestamp iso={__camel__.updated_at} />
        </Detail>
      </dl>
    </section>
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
