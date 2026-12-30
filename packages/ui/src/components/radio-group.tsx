"use client"

import { Radio as RadioPrimitive } from "@base-ui/react/radio"
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@acme/ui/lib/utils"

function RadioGroup({ className, ...props }: RadioGroupPrimitive.Props) {
  return (
    <RadioGroupPrimitive
      data-slot="radio-group"
      className={cn("grid w-full gap-2", className)}
      {...props}
    />
  )
}

/**
 * `default` is the round option beside a label. `swatch` is a colour choice —
 * a label's or a theme's dots: the fill is the caller's (a token class, or
 * data as a `style`), so the item only draws the border and, once checked, a
 * `foreground` outline offset from it, which reads on any fill in either
 * theme. The ring is focus's alone
 * (`gallery.test.ts`): a checked mark drawn as a ring sorts after
 * `focus-visible:` and hid the focus on the checked swatch, so focus draws its
 * ring past the outline, at `ring-offset-4`.
 */
const radioGroupItemVariants = cva(
  "group/radio-group-item peer relative flex aspect-square shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive",
  {
    variants: {
      variant: {
        default:
          "size-4 border border-input focus-visible:border-ring dark:bg-border/30 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground dark:data-checked:bg-primary",
        swatch:
          "size-7 border border-border transition-shadow focus-visible:ring-offset-4 data-checked:outline-2 data-checked:outline-offset-2 data-checked:outline-foreground data-checked:outline-solid",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function RadioGroupItem({
  className,
  variant = "default",
  children,
  ...props
}: RadioPrimitive.Root.Props & VariantProps<typeof radioGroupItemVariants>) {
  return (
    <RadioPrimitive.Root
      data-slot="radio-group-item"
      data-variant={variant}
      className={cn(radioGroupItemVariants({ variant }), className)}
      {...props}
    >
      {variant === "swatch" ? (
        children
      ) : (
        <RadioPrimitive.Indicator
          data-slot="radio-group-indicator"
          className="flex items-center justify-center"
        >
          {children ?? <span className="size-2 rounded-full bg-current" />}
        </RadioPrimitive.Indicator>
      )}
    </RadioPrimitive.Root>
  )
}

export { RadioGroup, RadioGroupItem, radioGroupItemVariants }
