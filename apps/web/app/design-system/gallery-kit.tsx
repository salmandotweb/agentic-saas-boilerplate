import { Badge } from "@acme/ui/components/badge"
import { cn } from "@acme/ui/lib/utils"
import type { ReactNode } from "react"

import { GALLERY_SECTIONS, type GallerySectionId } from "./gallery"

/**
 * The gallery's page furniture: one titled section per entry in
 * `GALLERY_SECTIONS`, a labelled row per variant set, and a framed specimen
 * for anything that needs its own surface.
 */
export function GallerySection({
  id,
  title,
  description,
  children,
}: {
  id: GallerySectionId
  title: string
  description?: ReactNode
  children: ReactNode
}) {
  const section = GALLERY_SECTIONS.find((entry) => entry.id === id)
  const headingId = `${id}-title`
  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className="scroll-mt-28 border-b border-border py-12 last:border-b-0"
    >
      <div className="mb-8 flex flex-col items-start gap-3">
        <Badge variant="eyebrow">{section?.label ?? id}</Badge>
        <h2 id={headingId} className="type-h2">
          {title}
        </h2>
        {description ? (
          <p className="max-w-2xl type-body text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-8">{children}</div>
    </section>
  )
}

/** A label on the left, the variants on the right; stacked below 768. */
export function GalleryRow({
  label,
  className,
  children,
}: {
  label: string
  className?: string
  children: ReactNode
}) {
  return (
    <div className="grid gap-3 py-4 not-last:border-b not-last:border-border md:grid-cols-[11rem_1fr]">
      <div className="pt-1 type-label text-muted-foreground">{label}</div>
      <div
        className={cn("flex min-w-0 flex-wrap items-center gap-3", className)}
      >
        {children}
      </div>
    </div>
  )
}

/**
 * One framed example: a mono caption naming what it is and where the product
 * shows it, and the thing itself on the page's background.
 */
export function Specimen({
  title,
  note,
  className,
  children,
}: {
  title: string
  /** Where it appears, or what state it is in. */
  note?: string
  className?: string
  children: ReactNode
}) {
  return (
    <figure className="flex min-w-0 flex-col gap-2">
      <figcaption className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="type-label text-foreground">{title}</span>
        {note ? (
          <span className="text-xs text-muted-foreground">{note}</span>
        ) : null}
      </figcaption>
      <div
        className={cn(
          "min-w-0 rounded-lg border border-dashed border-border p-4",
          className
        )}
      >
        {children}
      </div>
    </figure>
  )
}

/** Two or three specimens abreast on a wide screen, one below 768. */
export function SpecimenGrid({
  columns = 2,
  children,
}: {
  columns?: 2 | 3
  children: ReactNode
}) {
  return (
    <div
      className={cn(
        "grid gap-6",
        columns === 2 ? "lg:grid-cols-2" : "md:grid-cols-2 xl:grid-cols-3"
      )}
    >
      {children}
    </div>
  )
}
