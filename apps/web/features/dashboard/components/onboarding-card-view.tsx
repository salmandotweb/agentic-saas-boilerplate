"use client"

import type { OnboardingStep } from "@acme/shared/constants"
import { updateWorkspaceSchema } from "@acme/shared/schemas"
import { Button } from "@acme/ui/components/button"
import { Input } from "@acme/ui/components/input"
import { Label } from "@acme/ui/components/label"
import { cn } from "@acme/ui/lib/utils"
import { CheckIcon } from "lucide-react"
import { type ReactNode, useId, useRef, useState } from "react"

import { schemaErrors } from "@/features/auth/form-errors"
import { whoMay } from "@/lib/roles"

export type OnboardingCardViewProps = {
  workspaceName: string
  /** `onboardingProgress().steps`: which of the three hold. */
  steps: Readonly<Record<OnboardingStep, boolean>>
  /** The caller may rename the Workspace (`ROLE_FLOOR.editWorkspace`). */
  canRename: boolean
  /** The caller may invite (`ROLE_FLOOR.manageMembers`). */
  canInvite: boolean
  /** The caller may create a Project (`ROLE_FLOOR.editProjects`). */
  canCreateProject: boolean
  /**
   * Save the name typed on the card: the same `PATCH /workspaces/:id` the
   * settings form sends, so the step ticks without leaving the dashboard.
   */
  onRename: (name: string) => void
  /** The rename is saving, or saved and the card is being derived again. */
  renaming?: boolean
  /** Why the rename did not save, under the name field. */
  renameFailure?: string | null
  /** The name field was closed without saving. */
  onRenameCancel?: () => void
  /** Open the name field from the first render (the gallery). */
  defaultRenameOpen?: boolean
  onInvite: () => void
  onCreateProject: () => void
  /** "Dismiss": writes `onboarding_dismissed_at`, and the card is gone. */
  onDismiss: () => void
  dismissing?: boolean
  /** Why "Dismiss" did not save, while its button is still on screen. */
  dismissFailure?: string | null
}

type Row = {
  step: OnboardingStep
  title: string
  done: boolean
  /** What the open step asks for; a done step drops it. */
  description: string
  /** Under the description: the name field on the first step. */
  detail?: ReactNode
  /** Null when the caller's role cannot take it: the row names who can. */
  action: ((primary: boolean) => ReactNode) | null
  /** The step's own form is open under it, and its submit is the action. */
  editing?: boolean
  whoCan: string
}

/**
 * The onboarding card on `/dashboard` (scope 08): three steps, in order —
 * name the Workspace, invite a teammate, create a project — each done from
 * the card and ticking in place as it becomes true, and the card gone once
 * all three hold or the User dismisses it. Rename opens the name field on its own row. Progress
 * is derived (`onboardingProgress`), never stored; this view only shows it.
 * A step the caller's role cannot take is shown without its action and says
 * whom to ask, so every Member waits on the same three. The next step's
 * action is the card's one filled CTA; never a modal tour. A done step keeps
 * its tick and a muted title and drops its description, so the open steps
 * are all that reads as work.
 */
export function OnboardingCardView({
  workspaceName,
  steps,
  canRename,
  canInvite,
  canCreateProject,
  onRename,
  renaming = false,
  renameFailure = null,
  onRenameCancel,
  defaultRenameOpen = false,
  onInvite,
  onCreateProject,
  onDismiss,
  dismissing = false,
  dismissFailure = null,
}: OnboardingCardViewProps) {
  const headingId = useId()
  const [renameOpen, setRenameOpen] = useState(defaultRenameOpen)
  // Closing the field hands focus back to the Rename button it came from.
  const refocusRename = useRef(false)
  const focusRenameButton = (node: HTMLButtonElement | null) => {
    if (node && refocusRename.current) {
      refocusRename.current = false
      node.focus()
    }
  }

  const rows: Row[] = [
    {
      step: "name_workspace",
      title: "Name your workspace",
      done: steps.name_workspace,
      // The current name is the card's heading and the page's eyebrow.
      description: "Use the name your team knows it by.",
      detail:
        canRename && renameOpen && !steps.name_workspace ? (
          <RenameForm
            workspaceName={workspaceName}
            // Opened by a click, the field takes focus; open from the first
            // render (the gallery), it leaves focus where it is.
            autoFocus={!defaultRenameOpen}
            saving={renaming}
            failure={renameFailure}
            onSave={onRename}
            onCancel={() => {
              refocusRename.current = true
              setRenameOpen(false)
              onRenameCancel?.()
            }}
          />
        ) : null,
      // While the field is open, its Save is the step's action.
      editing: canRename && renameOpen,
      action:
        canRename && !renameOpen
          ? (primary) => (
              <Button
                ref={focusRenameButton}
                variant={primary ? "cta" : "cta-outline"}
                size="sm"
                onClick={() => setRenameOpen(true)}
              >
                Rename
              </Button>
            )
          : null,
      whoCan: `Ask ${whoMay("editWorkspace")} to rename it.`,
    },
    {
      step: "invite_teammate",
      title: "Invite people",
      done: steps.invite_teammate,
      description: "Bring the people you work with into this workspace.",
      action: canInvite
        ? (primary) => (
            <Button
              variant={primary ? "cta" : "cta-outline"}
              size="sm"
              onClick={onInvite}
            >
              Invite
            </Button>
          )
        : null,
      whoCan: `Ask ${whoMay("manageMembers")} to invite people.`,
    },
    {
      step: "create_project",
      title: "Create a project",
      done: steps.create_project,
      description: "Give your team's work a place to live.",
      action: canCreateProject
        ? (primary) => (
            <Button
              variant={primary ? "cta" : "cta-outline"}
              size="sm"
              onClick={onCreateProject}
            >
              New project
            </Button>
          )
        : null,
      whoCan: `Ask ${whoMay("editProjects")} to create one.`,
    },
  ]

  const done = rows.filter((row) => row.done).length
  const current = rows.findIndex((row) => !row.done)
  const primary = rows.findIndex(
    (row) => !row.done && (row.action !== null || row.editing)
  )

  return (
    <section
      aria-labelledby={headingId}
      data-slot="onboarding-card"
      className="min-w-0 rounded-xl border border-border bg-card"
    >
      {/* The count sits beside the eyebrow, so the heading keeps the card's
          full width at every size and the count never wraps under it. */}
      <div className="border-b border-border px-5 py-5 sm:px-6">
        <div className="flex items-center justify-between gap-4">
          <p className="type-label text-muted-foreground">Getting started</p>
          <div className="flex shrink-0 items-center gap-2">
            <p
              aria-live="polite"
              aria-atomic="true"
              className="rounded-lg border border-border px-3 py-1.5 type-label text-muted-foreground"
            >
              <span data-numeric className="text-success">
                {done}
              </span>{" "}
              of {rows.length} done
            </p>
            <Button
              variant="ghost"
              size="sm"
              disabled={dismissing}
              onClick={onDismiss}
            >
              {dismissing ? "Hiding…" : "Dismiss"}
            </Button>
          </div>
        </div>
        <h2 id={headingId} className="mt-2 type-h3 break-words">
          Set up {workspaceName}
        </h2>
        <p className="mt-1 max-w-prose type-body text-muted-foreground">
          Three quick steps to get your team started.
        </p>
      </div>

      <ol aria-label="Setup steps" className="divide-y divide-border">
        {rows.map((row, index) => (
          <li
            key={row.step}
            data-step={row.step}
            aria-current={index === current ? "step" : undefined}
            className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-6"
          >
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <span
                aria-hidden="true"
                className={cn(
                  "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border font-mono text-xs",
                  row.done
                    ? "border-success/40 text-success"
                    : index === current
                      ? "border-primary text-primary"
                      : "border-border text-muted-foreground"
                )}
              >
                {row.done ? <CheckIcon className="size-3.5" /> : index + 1}
              </span>
              <div className="min-w-0 flex-1">
                <p
                  className={cn(
                    "text-sm font-medium",
                    row.done ? "text-muted-foreground" : "text-foreground"
                  )}
                >
                  {row.title}
                  <span className="sr-only">
                    {row.done ? ", done" : ", to do"}
                  </span>
                </p>
                {row.done ? null : (
                  <p className="mt-1 type-body break-words text-muted-foreground">
                    {row.description}
                  </p>
                )}
                {row.detail}
              </div>
            </div>
            {row.done || row.editing ? null : row.action ? (
              <div className="shrink-0 pl-9 sm:pl-0">
                {row.action(index === primary)}
              </div>
            ) : (
              <p className="pl-9 text-xs text-muted-foreground sm:max-w-52 sm:pl-0 sm:text-right">
                {row.whoCan}
              </p>
            )}
          </li>
        ))}
      </ol>

      {dismissFailure ? (
        <p
          role="alert"
          className="border-t border-border px-5 py-3 text-sm text-destructive sm:px-6"
        >
          {dismissFailure}
        </p>
      ) : null}
    </section>
  )
}

/**
 * The first step done on the card: the Workspace's name, validated as the
 * settings form validates it, saved through the same `PATCH`. Its Save is the
 * step's filled CTA while it is open; a refusal is said under the field.
 */
function RenameForm({
  workspaceName,
  autoFocus,
  saving,
  failure,
  onSave,
  onCancel,
}: {
  workspaceName: string
  autoFocus: boolean
  saving: boolean
  failure: string | null
  onSave: (name: string) => void
  onCancel: () => void
}) {
  const fieldId = useId()
  const [draft, setDraft] = useState(workspaceName)
  const [invalid, setInvalid] = useState<string | null>(null)
  const name = draft.trim()
  const error = invalid ?? failure
  const errorId = `${fieldId}-error`

  return (
    <form
      noValidate
      aria-label="Rename the workspace"
      aria-busy={saving}
      className="mt-3 flex max-w-lg flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (saving || name === workspaceName) return
        const refused = schemaErrors<"name">(updateWorkspaceSchema, { name })
        setInvalid(refused?.name ?? null)
        if (!refused) onSave(name)
      }}
    >
      <Label htmlFor={fieldId} className="type-label text-muted-foreground">
        Workspace name
      </Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id={fieldId}
          name="name"
          autoComplete="organization"
          autoFocus={autoFocus}
          value={draft}
          disabled={saving}
          onChange={(event) => {
            setDraft(event.target.value)
            setInvalid(null)
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
        />
        <div className="flex shrink-0 gap-2">
          <Button
            type="submit"
            variant="cta"
            size="sm"
            disabled={saving || name === workspaceName}
          >
            {saving ? "Saving…" : "Save"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={saving}
            onClick={onCancel}
          >
            Cancel
          </Button>
        </div>
      </div>
      {error ? (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  )
}
