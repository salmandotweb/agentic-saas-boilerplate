"use client"

import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@acme/ui/lib/utils"

const badgeVariants = cva(
  "group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-md border border-transparent px-1.5 text-xs font-medium whitespace-nowrap transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 aria-invalid:border-destructive [&>svg]:pointer-events-none [&>svg]:size-3!",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a]:hover:bg-primary/90",
        secondary:
          "bg-secondary text-secondary-foreground [a]:hover:bg-secondary/80",
        outline: "border-border text-foreground [a]:hover:bg-muted",
        ghost: "hover:bg-muted hover:text-muted-foreground",
        link: "text-primary underline-offset-4 hover:underline",
        /** Status tints — never a fill, so a state reads as a note, not a button. */
        destructive:
          "bg-destructive/10 text-destructive dark:bg-destructive/20 [a]:hover:bg-destructive/15",
        success:
          "bg-success/10 text-success dark:bg-success/15 [a]:hover:bg-success/15",
        warning:
          "bg-warning/10 text-warning dark:bg-warning/15 [a]:hover:bg-warning/15",
        info: "bg-info/10 text-info dark:bg-info/15 [a]:hover:bg-info/15",
        /**
         * The brand. Marketing surfaces only, and it is that screen's one
         * highlight, so nothing else there may be.
         */
        highlight:
          "bg-highlight text-highlight-foreground [a]:hover:bg-highlight/90",
        /** Section eyebrow: `BUILT FOR TEAMS` — mono, ink on accent. */
        eyebrow:
          "h-6 bg-accent px-2.5 font-mono text-2xs font-medium tracking-label text-primary uppercase dark:bg-primary/15",
        /** Metadata chip: `ARCHIVED`, `THIS WEEK` — mono, quiet. */
        mono: "border-border bg-muted font-mono text-2xs font-normal tracking-label text-muted-foreground uppercase",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Badge({
  className,
  variant = "default",
  render,
  ...props
}: useRender.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return useRender({
    defaultTagName: "span",
    props: mergeProps<"span">(
      {
        className: cn(badgeVariants({ variant }), className),
      },
      props
    ),
    render,
    state: {
      slot: "badge",
      variant,
    },
  })
}

export { Badge, badgeVariants }
