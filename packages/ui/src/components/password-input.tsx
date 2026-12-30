"use client"

import { EyeIcon, EyeOffIcon } from "lucide-react"
import { type ComponentProps, useState } from "react"

import { Button } from "@acme/ui/components/button"
import { Input } from "@acme/ui/components/input"
import { cn } from "@acme/ui/lib/utils"

/**
 * A password field with a show/hide toggle inside its right edge: the
 * `Input` itself — label, `aria-invalid`, `aria-describedby` and focus all
 * its own — and a ghost icon button that shows the typed text and hides it
 * again. The button keeps one name and says whether it is on with
 * `aria-pressed`, so a screen reader hears a toggle rather than a label that
 * changes under it; it names the input it controls (`aria-controls`). Where
 * a form has two password fields, `toggleLabel` names each toggle after its
 * field — "Show current password", "Show new password" — so the two are
 * told apart. `className` styles the wrapper.
 */
function PasswordInput({
  className,
  toggleLabel = "Show password",
  ...props
}: Omit<ComponentProps<typeof Input>, "type"> & {
  /** The toggle's name: "Show password" unless the form has two. */
  toggleLabel?: string
}) {
  const [shown, setShown] = useState(false)
  return (
    <div data-slot="password-input" className={cn("relative", className)}>
      <Input {...props} type={shown ? "text" : "password"} className="pr-9" />
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={toggleLabel}
        aria-controls={props.id}
        aria-pressed={shown}
        disabled={props.disabled}
        className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground"
        onClick={() => setShown((current) => !current)}
      >
        {shown ? <EyeOffIcon aria-hidden /> : <EyeIcon aria-hidden />}
      </Button>
    </div>
  )
}

export { PasswordInput }
