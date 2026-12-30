"use client"

import { APP_NAME } from "@acme/shared/constants"
import { MODEL_CHOICES, type ModelChoice } from "@acme/shared/constants/models"
import {
  AI_PROMPT_MAX_LENGTH,
  type CreateAiGeneration,
  createAiGenerationSchema,
} from "@acme/shared/schemas"
import type { PlanLimitReached } from "@acme/shared/types/problem"
import { Button } from "@acme/ui/components/button"
import { Label } from "@acme/ui/components/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@acme/ui/components/select"
import { Textarea } from "@acme/ui/components/textarea"
import { formatCount } from "@acme/ui/lib/format"
import { useId, useState } from "react"

import { PlanLimitNotice } from "@/components/plan-limit-notice"
import { FieldMessage } from "@/components/settings-section"
import { FormFailure } from "@/features/auth/components/auth-form"
import { type FieldErrors, schemaErrors } from "@/features/auth/form-errors"
import { whoMay } from "@/lib/roles"

import { type ComposerField, modelLabel } from "../generations"

/** What the composer holds: the prompt as typed, and the model it runs on. */
export type ComposerValues = { prompt: string; model: ModelChoice }

/** What frees the allowance, said beside the limit's own sentence. */
const ALLOWANCE_REMEDY = "Your allowance starts again on the 1st of next month."

/**
 * Asking for a generation (scope 07), for `member` and above: a prompt, the
 * model from `MODEL_CHOICES`, and `Generate` — the page's primary action in
 * `primary`, since the top bar's `New project` is the screen's one brand
 * action (ADR-008). Controlled: the container holds the values, so a sent
 * prompt clears while the chosen model stays. The prompt is checked against
 * the API's own schema before anything is sent. A refusal is said where it
 * belongs: the month's allowance as `PlanLimitNotice`, a model this
 * deployment cannot run as a notice of its own, a field's under it, anything
 * else above the button.
 */
export function GenerationComposer({
  values,
  status,
  failure = null,
  serverErrors = {},
  planLimit = null,
  unavailableModel = null,
  monthlyLimit = null,
  onChange,
  onSubmit,
}: {
  values: ComposerValues
  status: "idle" | "sending"
  failure?: string | null
  serverErrors?: FieldErrors<ComposerField>
  /** The refusal past the month's allowance, and its sentence. */
  planLimit?: PlanLimitReached | null
  /** The name of a model this deployment has no provider for, once refused. */
  unavailableModel?: string | null
  /** The envelope's `limits.generationsPerMonth`; null where there is none. */
  monthlyLimit?: number | null
  onChange: (values: ComposerValues) => void
  onSubmit: (body: CreateAiGeneration) => void
}) {
  const sending = status === "sending"
  const promptId = useId()
  const modelId = useId()
  const [clientErrors, setClientErrors] = useState<FieldErrors<ComposerField>>(
    {}
  )
  const errors = { ...serverErrors, ...clientErrors }

  function change(next: ComposerValues) {
    setClientErrors({})
    onChange(next)
  }

  return (
    <form
      noValidate
      aria-label="New generation"
      aria-busy={sending}
      className="flex flex-col rounded-xl border border-border bg-card"
      onSubmit={(event) => {
        event.preventDefault()
        if (sending) return
        const body: CreateAiGeneration = {
          prompt: values.prompt,
          model: values.model,
        }
        const invalid = schemaErrors<ComposerField>(
          createAiGenerationSchema,
          body as Record<ComposerField, unknown>
        )
        setClientErrors(invalid ?? {})
        if (!invalid) onSubmit(body)
      }}
    >
      <div className="flex flex-col gap-2 p-4">
        <Label htmlFor={promptId}>Prompt</Label>
        <Textarea
          id={promptId}
          name="prompt"
          rows={4}
          className="min-h-28"
          placeholder="Draft a welcome email for new members."
          value={values.prompt}
          disabled={sending}
          onChange={(event) =>
            change({ ...values, prompt: event.target.value })
          }
          aria-invalid={errors.prompt ? true : undefined}
          aria-describedby={`${promptId}-hint`}
        />
        {errors.prompt ? (
          <FieldMessage id={`${promptId}-hint`} error>
            {errors.prompt}
          </FieldMessage>
        ) : (
          <FieldMessage id={`${promptId}-hint`}>
            <span data-numeric>
              {formatCount(values.prompt.length)} of{" "}
              {formatCount(AI_PROMPT_MAX_LENGTH)}
            </span>{" "}
            characters
          </FieldMessage>
        )}
      </div>

      {failure || planLimit || unavailableModel ? (
        <div className="flex flex-col gap-3 px-4 pb-4">
          <FormFailure failure={failure} />
          {planLimit ? (
            <PlanLimitNotice limit={planLimit} remedy={ALLOWANCE_REMEDY} />
          ) : null}
          {unavailableModel ? (
            <div
              role="alert"
              data-slot="provider-unavailable"
              className="flex flex-col gap-1.5 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2.5"
            >
              <p className="text-sm font-medium text-foreground">
                This model isn&apos;t available yet
              </p>
              <p className="type-body text-muted-foreground">
                {unavailableModel} can&apos;t run here yet. Choose another
                model, or ask whoever runs {APP_NAME} to add it.
              </p>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-end gap-x-4 gap-y-3 border-t border-border px-4 py-3">
        <div className="flex flex-col gap-2">
          <Label htmlFor={modelId}>Model</Label>
          <Select
            value={values.model}
            disabled={sending}
            onValueChange={(value) => {
              const choice = MODEL_CHOICES.find(
                (candidate) => candidate.binding === value
              )
              if (choice) change({ ...values, model: choice.binding })
            }}
          >
            <SelectTrigger
              id={modelId}
              className="min-w-44"
              aria-invalid={errors.model ? true : undefined}
              aria-describedby={errors.model ? `${modelId}-error` : undefined}
            >
              <SelectValue>{modelLabel(values.model)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {MODEL_CHOICES.map((choice) => (
                <SelectItem key={choice.binding} value={choice.binding}>
                  {choice.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {monthlyLimit === null ? null : (
          <p
            data-slot="generation-allowance"
            className="type-label text-muted-foreground sm:pb-2"
          >
            <span data-numeric>{formatCount(monthlyLimit)}</span> generations a
            month on your plan
          </p>
        )}
        <Button type="submit" disabled={sending} className="ml-auto">
          {sending ? "Starting…" : "Generate"}
        </Button>
        {/* On a line of its own below the row, so Generate keeps its place. */}
        {errors.model ? (
          <div className="basis-full">
            <FieldMessage id={`${modelId}-error`} error>
              {errors.model}
            </FieldMessage>
          </div>
        ) : null}
      </div>
    </form>
  )
}

/**
 * In the composer's place below its floor (`generateWithAi`): the reader
 * can read every generation, and is told whom to ask for one (`whoMay`).
 */
export function ComposerReadOnly() {
  return (
    <p
      data-slot="generation-read-only"
      className="rounded-lg border border-border bg-muted/40 px-3 py-2 type-body text-foreground"
    >
      Your role can read generations. Ask {whoMay("generateWithAi")} to generate
      one.
    </p>
  )
}
