import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"
import { ArrowRightIcon } from "lucide-react"
import type { ComponentProps } from "react"

import { cn } from "@acme/ui/lib/utils"

const buttonVariantClasses = cva(
  "group/button relative inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-colors outline-none select-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 has-data-[slot=button-arrow]:pr-0 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90",
        outline:
          "border-border bg-background text-foreground hover:bg-muted aria-expanded:bg-muted dark:bg-border/20 dark:hover:bg-border/40",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklab,var(--secondary),var(--foreground)_6%)] aria-expanded:bg-secondary",
        ghost:
          "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground",
        /**
         * Red text on its own tint. The hover tint is as deep as the label's
         * AA contrast allows on a card or a dialog, which is why the dark
         * resting tint is lighter than the badge's (`contrast.ts`).
         */
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/15 focus-visible:border-destructive focus-visible:ring-destructive dark:bg-destructive/15 dark:hover:bg-destructive/20",
        link: "text-primary underline-offset-4 hover:underline",
        /**
         * The brand, as the screen's single loudest action — the top bar's
         * New project. Never more than one on a screen: every other action
         * is ink (`default`), whatever it does.
         */
        highlight:
          "bg-highlight text-highlight-foreground hover:bg-highlight/90",
        /**
         * Marketing / onboarding CTA in ink: mono, uppercase, tracked, and
         * sized from the label scale rather than the body scale. Pairs with
         * `cta-outline`.
         */
        cta: "bg-primary font-mono text-xs font-medium tracking-label text-primary-foreground uppercase hover:bg-primary/90",
        /**
         * The loud half of the CTA pair: `cta`'s type and height in the brand
         * instead of ink. Reserved for the single most important call to
         * action on a page — the marketing hero — because the design system
         * gives the brand exactly one job
         * (`packages/ui/src/styles/globals.css`). Ink `cta` is the default;
         * reach for this only when nothing else on screen should compete.
         */
        "cta-highlight":
          "bg-highlight font-mono text-xs font-medium tracking-label text-highlight-foreground uppercase hover:bg-highlight/90",
        /**
         * The quiet half of the CTA pair. Same type and height as `cta`,
         * outlined instead of filled, so the two read as one control group and
         * only one of them shouts.
         */
        "cta-outline":
          "border-border bg-background font-mono text-xs font-medium tracking-label text-foreground uppercase hover:bg-muted dark:border-primary/50 dark:bg-transparent dark:hover:bg-primary/10",
      },
      size: {
        default:
          "h-8 gap-1.5 px-3 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        xs: "h-6 gap-1 px-2 text-xs has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 gap-1 px-2.5 text-[0.8125rem] has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-10 gap-2 px-4 has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3",
        xl: "h-12 gap-2 px-6 text-base has-data-[icon=inline-end]:pr-4 has-data-[icon=inline-start]:pl-4",
        icon: "size-8",
        "icon-xs": "size-6 [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-7 [&_svg:not([class*='size-'])]:size-3.5",
        "icon-lg": "size-10",
      },
    },
    compoundVariants: [
      {
        variant: "link",
        size: ["xs", "sm", "default", "lg", "xl"],
        className: "h-auto px-0",
      },
      // The mono label is a size smaller than the body text it replaces, so the
      // CTA pair keeps the button's height without crowding it.
      {
        variant: ["cta", "cta-highlight", "cta-outline"],
        size: ["xs", "sm"],
        className: "text-2xs",
      },
      {
        variant: ["cta", "cta-highlight", "cta-outline"],
        size: "lg",
        className: "px-5",
      },
      {
        variant: ["cta", "cta-highlight", "cta-outline"],
        size: "xl",
        className: "px-7 text-[0.8125rem]",
      },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

/**
 * The button classes for a variant and size, with a caller's `className`
 * merged over them (tailwind-merge), so `buttonVariants({ variant: "link",
 * className: "px-0" })` on a `<Link>` really loses the size's padding —
 * a bare cva call only concatenates, and the later utility in the stylesheet
 * would win instead.
 */
function buttonVariants(
  props?: Parameters<typeof buttonVariantClasses>[0]
): string {
  return cn(buttonVariantClasses(props))
}

function Button({
  className,
  variant = "default",
  size = "default",
  render,
  nativeButton,
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      render={render}
      // A `render` prop swaps the element out — usually for a Next `<Link>`,
      // which is an anchor. Base UI warns when it still assumes a native
      // <button>, so infer it here instead of making every call site say so.
      nativeButton={nativeButton ?? render === undefined}
      {...props}
    />
  )
}

/**
 * The divided arrow segment on the hero CTA (`START SHIPPING  →`). Render it as
 * the last child of a button; it stretches to the button's full height and
 * tints itself from the button's own text colour, so it suits any variant.
 */
function ButtonArrow({
  className,
  children,
  ...props
}: ComponentProps<"span">) {
  return (
    <span
      data-slot="button-arrow"
      aria-hidden="true"
      className={cn(
        "ml-3 flex h-full items-center self-stretch border-l border-current/20 bg-current/10 px-3 group-data-[size=xl]/button:px-4 group-data-[size=xs]/button:ml-2 group-data-[size=xs]/button:px-2",
        className
      )}
      {...props}
    >
      {children ?? <ArrowRightIcon className="size-3.5" />}
    </span>
  )
}

export { Button, ButtonArrow, buttonVariants }
