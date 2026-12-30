import type { ComponentProps } from "react"

import { cn } from "@acme/ui/lib/utils"

function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-16 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:bg-border/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:focus-visible:ring-2 md:text-sm dark:bg-border/30 dark:disabled:bg-border/80",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
