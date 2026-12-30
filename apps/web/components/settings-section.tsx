import { cn } from "@acme/ui/lib/utils"
import type { ReactNode } from "react"

/**
 * A settings card (scope 02 § Design reference: forms at a readable measure,
 * a one-line explanation under each field): a titled, bordered block of
 * rows, with a footer strip for the section's own action. The danger zone
 * is its own panel (`danger-zone.tsx`) and always comes last.
 */
export function SettingsSection({
  title,
  description,
  action,
  footer,
  className,
  children,
}: {
  title: string
  description?: ReactNode
  /** At the right of the heading, or under it on a narrow screen: "Sign out everywhere…". */
  action?: ReactNode
  /** The section's own submit, and what it last reported. */
  footer?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <section
      aria-label={title}
      data-slot="settings-section"
      className={cn("rounded-lg border border-border bg-card", className)}
    >
      {/* The text asks for 16rem before it shares the row: on a phone the
          action wraps under the description rather than squeezing it into
          a narrow column beside it. */}
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4">
        <div className="flex min-w-0 grow basis-64 flex-col gap-1">
          <h2 className="type-h4 text-foreground">{title}</h2>
          {description ? (
            <p className="type-body text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </header>
      <div className="px-5">{children}</div>
      {footer ? (
        <footer className="flex flex-wrap items-center justify-end gap-3 border-t border-border bg-muted/40 px-5 py-3">
          {footer}
        </footer>
      ) : null}
    </section>
  )
}

/**
 * The id of a `SettingsField`'s explanation, for the control it names to put
 * in its `aria-describedby`, so a screen reader hears the rule before the
 * first submit, as `AuthField`'s does.
 */
export function fieldHintId(controlId: string): string {
  return `${controlId}-hint`
}

/**
 * An `aria-describedby` from the ids that apply — the field's explanation,
 * its refusal — or none when neither does.
 */
export function describedBy(
  ...ids: readonly (string | false | null | undefined)[]
): string | undefined {
  const present = ids.filter(Boolean)
  return present.length > 0 ? present.join(" ") : undefined
}

/**
 * One setting: the mono label and its explanation on the left, the control
 * on the right, stacked below 1024. Beside the rail at 768 the two columns
 * would leave the control about 180px, too narrow for a time zone or an
 * address, so they share the row only from `lg`. Rows divide with a
 * hairline. With `htmlFor`, the explanation carries `fieldHintId(htmlFor)`
 * for the control's `aria-describedby`.
 */
export function SettingsField({
  label,
  description,
  htmlFor,
  children,
}: {
  label: string
  description?: ReactNode
  /** The control's id, so the label names it and the explanation describes it. */
  htmlFor?: string
  children: ReactNode
}) {
  const LabelTag = htmlFor ? "label" : "p"
  return (
    <div
      data-slot="settings-field"
      className="grid gap-3 py-4 not-last:border-b not-last:border-border lg:grid-cols-[14rem_1fr] lg:gap-8"
    >
      <div className="flex flex-col gap-1 lg:pt-1.5">
        <LabelTag
          htmlFor={htmlFor}
          className="type-label text-muted-foreground"
        >
          {label}
        </LabelTag>
        {description ? (
          <p
            id={htmlFor ? fieldHintId(htmlFor) : undefined}
            className="text-xs text-muted-foreground"
          >
            {description}
          </p>
        ) : null}
      </div>
      <div className="flex max-w-xl min-w-0 flex-col gap-2">{children}</div>
    </div>
  )
}

/** The sentence under a control: its refusal (announced), or a hint. */
export function FieldMessage({
  id,
  error = false,
  children,
}: {
  id?: string
  error?: boolean
  children: ReactNode
}) {
  return (
    <p
      id={id}
      role={error ? "alert" : undefined}
      className={cn(
        "type-body",
        error ? "text-destructive" : "text-muted-foreground"
      )}
    >
      {children}
    </p>
  )
}
