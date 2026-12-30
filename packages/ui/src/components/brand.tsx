import { cva, type VariantProps } from "class-variance-authority"
import type { ComponentProps } from "react"

import { cn } from "@acme/ui/lib/utils"

/**
 * Two stacked chevrons: the Acme mark, a stand-in for the product's own.
 * Drawn in `currentColor`, ink from the lockup, so it inverts cleanly on a
 * dark surface and never spends the brand colour, which is each screen's one
 * highlight.
 */
export const ACME_MARK_PATH =
  "M12 3 22 8.8l-3.4 2L12 7 5.4 10.8 2 8.8Zm0 9.2L22 18l-3.4 2L12 16.2 5.4 20 2 18Z"

/** Decorative when paired with text; give a standalone mark a label. */
function AcmeMark({
  className,
  "aria-label": label,
  ...props
}: ComponentProps<"svg">) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? "img" : undefined}
      focusable="false"
      className={cn("size-6 shrink-0", className)}
      {...props}
    >
      <path d={ACME_MARK_PATH} />
    </svg>
  )
}

const brandVariants = cva(
  "inline-flex items-center font-heading font-semibold tracking-tight whitespace-nowrap",
  {
    variants: {
      size: {
        sm: "gap-1.5 text-sm",
        default: "gap-2 text-base",
        lg: "gap-2.5 text-xl",
      },
    },
    defaultVariants: {
      size: "default",
    },
  }
)

const brandMarkVariants = cva("text-primary", {
  variants: {
    size: {
      sm: "size-5",
      default: "size-6",
      lg: "size-8",
    },
  },
  defaultVariants: {
    size: "default",
  },
})

/**
 * The Acme lockup. `full` is mark + wordmark (the default), `mark` is the
 * chevrons alone for avatars and favicons, `wordmark` is the text alone for
 * places that already carry the mark.
 */
function Brand({
  className,
  markClassName,
  textClassName,
  size = "default",
  variant = "full",
  ...props
}: ComponentProps<"span"> &
  VariantProps<typeof brandVariants> & {
    variant?: "full" | "mark" | "wordmark"
    markClassName?: string
    textClassName?: string
  }) {
  return (
    <span
      data-slot="brand"
      data-variant={variant}
      data-size={size}
      className={cn(brandVariants({ size }), className)}
      {...props}
    >
      {variant !== "wordmark" && (
        <AcmeMark
          aria-label={variant === "mark" ? "Acme" : undefined}
          className={cn(brandMarkVariants({ size }), markClassName)}
        />
      )}
      {variant !== "mark" && (
        <span data-slot="brand-wordmark" className={textClassName}>
          Acme
        </span>
      )}
    </span>
  )
}

export { Brand, AcmeMark, brandVariants, brandMarkVariants }
