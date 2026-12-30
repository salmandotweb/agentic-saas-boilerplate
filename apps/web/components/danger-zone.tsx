"use client"

import { Button } from "@acme/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@acme/ui/components/dialog"
import { Input } from "@acme/ui/components/input"
import { Label } from "@acme/ui/components/label"
import { type FormEvent, type ReactNode, useId, useState } from "react"

/**
 * The danger zone, uniform across the product (scope 02 § Danger zone
 * rules): a `border-destructive` panel at the bottom of a settings page, one
 * row per action, each stating its exact consequence in a sentence. No
 * action here is a single click or a hover-reveal: each opens `DangerConfirm`,
 * which repeats the consequence and, for one that cannot be undone — a
 * delete, an ownership transfer — asks for the object's name typed out.
 */
export function DangerZone({
  description,
  children,
}: {
  description?: ReactNode
  children: ReactNode
}) {
  const titleId = useId()
  return (
    <section
      aria-labelledby={titleId}
      data-slot="danger-zone"
      className="rounded-lg border border-destructive/40 bg-card"
    >
      <header className="flex flex-col gap-1 border-b border-destructive/20 px-5 py-4">
        <h2 id={titleId} className="type-h4 text-destructive">
          Danger zone
        </h2>
        {description ? (
          <p className="type-body text-muted-foreground">{description}</p>
        ) : null}
      </header>
      <div className="flex flex-col divide-y divide-border">{children}</div>
    </section>
  )
}

/**
 * One action: what it is, what it does, and its control — beside the
 * sentence from 1024, and under it below: beside the rail at 768 the button
 * would leave the consequence about 280px, and a two-line sentence three.
 */
export function DangerZoneRow({
  title,
  consequence,
  action,
  children,
}: {
  title: string
  /** The exact consequence, in a sentence (scope 02). */
  consequence: ReactNode
  action: ReactNode
  /** Beneath the consequence: why the action is unavailable, a failure. */
  children?: ReactNode
}) {
  return (
    <div
      data-slot="danger-zone-row"
      className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-start lg:justify-between lg:gap-8"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="text-sm font-medium text-foreground">{title}</h3>
        <p className="max-w-prose type-body text-muted-foreground">
          {consequence}
        </p>
        {children}
      </div>
      <div className="shrink-0">{action}</div>
    </div>
  )
}

export type DangerConfirmProps = {
  /** The row's button, which opens the dialog: "Delete workspace…". */
  trigger: string
  /**
   * `destructive` for an action that cannot be undone; `outline` for one
   * that can (archive, restore), which still confirms but asks for no name.
   */
  variant?: "destructive" | "outline"
  /** The trigger's look where a row is dense — a table's `ghost`. */
  triggerVariant?: "destructive" | "outline" | "ghost"
  /** The trigger's accessible name, when its label alone is ambiguous. */
  triggerLabel?: string
  /** Leaves the trigger disabled; the row says why. */
  disabled?: boolean
  /** "Delete Ada's workspace?" */
  title: string
  /** The consequence again, where the decision is made. */
  consequence: ReactNode
  /**
   * The object's name, which must be typed out (`normalizeTypedName`)
   * before the action is offered — for a delete or a transfer. Omitted for
   * a reversible action.
   */
  typedName?: string
  /**
   * False while a choice the decision needs is still open — a transfer's new
   * owner, picked in `children` — which holds the action back as an untyped
   * name does.
   */
  ready?: boolean
  /** "Delete workspace", and while it runs "Deleting…". */
  confirmLabel: string
  pendingLabel: string
  pending: boolean
  /** Why the last attempt failed: the API's sentence, as the dialog's alert. */
  failure?: string | null
  /**
   * A refusal that says more than a sentence and carries its own
   * `role="alert"` — `PlanLimitNotice` for a restore past the plan's limit.
   * Shown as it is, in place of `failure`, never inside its box.
   */
  notice?: ReactNode
  /**
   * Runs the action. The dialog closes once it has resolved and `pending`
   * is false — a caller that moves on to another page keeps `pending` true
   * until it lands, and the dialog holds, saying so, until then — and stays
   * open when it rejects, with `failure` or `notice` saying why.
   */
  onConfirm: () => Promise<unknown>
  /** Told when the dialog closes, so a caller can clear a stale failure. */
  onClose?: () => void
  /** More of the decision: a transfer picks the new owner here. */
  children?: ReactNode
}

/**
 * A typed name as the comparison sees it: surrounding spaces dropped, one
 * Unicode form, and curly quotes and apostrophes read as straight ones. A
 * phone's smart punctuation turns the `'` in "Ada's workspace" — the name
 * every sign-up gets — into `’` as it is typed, which must not leave the
 * action disabled with no reason given. Case and every other character
 * still count.
 */
export function normalizeTypedName(value: string): string {
  return value
    .trim()
    .normalize("NFC")
    .replace(/[\u2018\u2019\u201A\u201B\u02BC\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
}

/**
 * The confirmation every danger-zone action goes through. The typed name is
 * compared exactly, apart from what `normalizeTypedName` evens out: a delete
 * is a deliberate act, so the name has to be read, not guessed at.
 */
export function DangerConfirm({
  trigger,
  variant = "destructive",
  triggerVariant = variant,
  triggerLabel,
  disabled = false,
  title,
  consequence,
  typedName,
  ready = true,
  confirmLabel,
  pendingLabel,
  pending,
  failure,
  notice,
  onConfirm,
  onClose,
  children,
}: DangerConfirmProps) {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState("")
  // The action resolved: close once the caller no longer reports it pending.
  const [done, setDone] = useState(false)
  const inputId = useId()
  const confirmed =
    ready &&
    (typedName === undefined ||
      normalizeTypedName(typed) === normalizeTypedName(typedName))

  function change(next: boolean) {
    if (pending || done) return
    setOpen(next)
    if (!next) {
      setTyped("")
      onClose?.()
    }
  }

  // Landed, and nothing is pending any more: close, as a render adjusts
  // state it derives from its props.
  if (done && !pending) {
    setDone(false)
    setOpen(false)
    setTyped("")
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!confirmed || pending || done) return
    try {
      await onConfirm()
      setDone(true)
    } catch {
      // `failure` explains it; the dialog stays open to try again.
    }
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogTrigger
        disabled={disabled}
        aria-label={triggerLabel}
        render={<Button variant={triggerVariant} size="sm" />}
      >
        {trigger}
      </DialogTrigger>
      <DialogContent>
        <form
          noValidate
          onSubmit={submit}
          aria-busy={pending || done}
          className="flex flex-col gap-4"
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{consequence}</DialogDescription>
          </DialogHeader>

          {children}

          {typedName !== undefined ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor={inputId} className="block leading-normal">
                Type “
                <span className="font-mono text-foreground select-all">
                  {typedName}
                </span>
                ” to confirm
              </Label>
              <Input
                id={inputId}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
              />
            </div>
          ) : null}

          {notice ??
            (failure ? (
              <p
                role="alert"
                className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 type-body text-destructive"
              >
                {failure}
              </p>
            ) : null)}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending || done}
              onClick={() => change(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant={variant === "destructive" ? "destructive" : "default"}
              disabled={!confirmed || pending || done}
            >
              {pending || done ? pendingLabel : confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
