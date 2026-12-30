"use client"

import { Button } from "@acme/ui/components/button"
import { Input } from "@acme/ui/components/input"
import { cn } from "@acme/ui/lib/utils"
import { CheckIcon, CopyIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"

/** How long the button says "Copied" before it offers the copy again. */
const COPIED_FOR_MS = 2000

/** What the last press of Copy came to. */
export type CopyStatus = "idle" | "copied" | "failed"

/**
 * A value to take somewhere else — a service token, a Workspace's id — in a
 * read-only field with a labelled Copy button beside it. The button says
 * "Copied" once the value is on the clipboard, and a screen reader hears it.
 * A browser that refuses the clipboard is said in a sentence, with the field
 * still selectable by hand: a silent button would read as a copy that worked.
 */
export function CopyFieldView({
  id,
  label,
  value,
  status = "idle",
  onCopy,
  className,
}: {
  /** The field's id, when a visible `<label>` names it. */
  id?: string
  /** What the value is: "Workspace ID". It names the field and the button. */
  label: string
  value: string
  status?: CopyStatus
  onCopy: () => void
  className?: string
}) {
  const copied = status === "copied"
  return (
    <div
      data-slot="copy-field"
      className={cn("flex flex-col gap-2", className)}
    >
      <div className="flex items-center gap-2">
        <Input
          id={id}
          aria-label={id ? undefined : label}
          readOnly
          value={value}
          spellCheck={false}
          className="min-w-0 font-mono"
          onFocus={(event) => event.target.select()}
        />
        {/* A width both words fit, so the field does not jump when it says
            "Copied". Named with what it copies: a panel can hold two. */}
        <Button
          type="button"
          variant="outline"
          className="min-w-24 shrink-0"
          aria-label={`${copied ? "Copied" : "Copy"} ${label}`}
          onClick={onCopy}
        >
          {copied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      {/* `aria-live` rather than a second `role="status"` beside a form's
          own: mounted from the start, so the change is what is announced. */}
      <span aria-live="polite" className="sr-only">
        {copied ? `${label} copied` : null}
      </span>
      {status === "failed" ? (
        <p role="alert" className="type-body text-destructive">
          Your browser blocked the copy. Select the text and copy it yourself.
        </p>
      ) : null}
    </div>
  )
}

/** `CopyFieldView` with the clipboard behind its button. */
export function CopyField({
  id,
  label,
  value,
  className,
}: {
  id?: string
  label: string
  value: string
  className?: string
}) {
  const [status, setStatus] = useState<CopyStatus>("idle")
  const reset = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (reset.current) clearTimeout(reset.current)
    },
    []
  )

  async function copy() {
    if (reset.current) clearTimeout(reset.current)
    try {
      // Undefined on a page not served over HTTPS: the catch says so too.
      await navigator.clipboard.writeText(value)
    } catch {
      setStatus("failed")
      return
    }
    setStatus("copied")
    reset.current = setTimeout(() => setStatus("idle"), COPIED_FOR_MS)
  }

  return (
    <CopyFieldView
      id={id}
      label={label}
      value={value}
      status={status}
      onCopy={() => void copy()}
      className={className}
    />
  )
}
