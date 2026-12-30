"use client"

import { APP_NAME } from "@acme/shared/constants"
import { MODEL_CHOICES } from "@acme/shared/constants/models"
import {
  CHAT_MESSAGE_MAX_LENGTH,
  type SendMessage,
  sendMessageSchema,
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
import { SquareIcon } from "lucide-react"
import { type KeyboardEvent, type Ref, useId, useState } from "react"

import { PlanLimitNotice } from "@/components/plan-limit-notice"
import { FieldMessage } from "@/components/settings-section"
import { modelLabel } from "@/features/ai/generations"
import { FormFailure } from "@/features/auth/components/auth-form"
import { type FieldErrors, schemaErrors } from "@/features/auth/form-errors"
import { whoMay } from "@/lib/roles"

import type { ComposerField } from "../chat"

/**
 * What the composer holds: the message as typed, and the binding its reply
 * runs on — a conversation's own, which may be one the list no longer
 * offers.
 */
export type ComposerValues = { content: string; model: string }

/** What frees the allowance, said beside the limit's own sentence. */
const ALLOWANCE_REMEDY = "Your allowance starts again on the 1st of next month."

/**
 * Enter sends where there is a keyboard to hold Shift on; on a touch
 * keyboard it adds a line, as its return key says, and `Send` sends.
 */
function entersALine(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
  if (event.shiftKey || event.nativeEvent.isComposing) return true
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches
  )
}

/**
 * Writing a message (scope 11), for `member` and above: the message, the
 * model from `MODEL_CHOICES`, and `Send` — the page's primary action in
 * `primary`, since the top bar's `New project` is the screen's one brand
 * action (ADR-008). While a reply is being written the action is `Stop`,
 * in the same place; the next message can be drafted meanwhile, and waits.
 * Controlled: the container holds the values, so a sent message clears
 * while the chosen model stays. The message is checked against the API's
 * own schema before anything is sent. A refusal is said where it belongs:
 * the month's allowance as `PlanLimitNotice`, a model this deployment cannot
 * run as a notice of its own, a field's under it, anything else above the
 * button.
 */
export function ChatComposer({
  values,
  status,
  failure = null,
  serverErrors = {},
  planLimit = null,
  unavailableModel = null,
  monthlyLimit = null,
  savingModel = false,
  inputRef,
  onChange,
  onSubmit,
  onStop,
}: {
  values: ComposerValues
  /**
   * `sending` a message; `replying` while its reply is queued or being
   * written; `stopping` once `Stop` was pressed and until the reply settles.
   */
  status: "idle" | "sending" | "replying" | "stopping"
  failure?: string | null
  serverErrors?: FieldErrors<ComposerField>
  /** The refusal past the month's allowance, and its sentence. */
  planLimit?: PlanLimitReached | null
  /** The name of a model this deployment has no provider for, once refused. */
  unavailableModel?: string | null
  /** The envelope's `limits.chatMessagesPerMonth`; null where there is none. */
  monthlyLimit?: number | null
  /** The conversation's model is being changed: nothing is sent meanwhile. */
  savingModel?: boolean
  /** The message field, for a caller that sends focus to it. */
  inputRef?: Ref<HTMLTextAreaElement>
  onChange: (values: ComposerValues) => void
  onSubmit: (body: SendMessage) => void
  /** `Stop`, offered while a reply is being written. */
  onStop?: () => void
}) {
  const sending = status === "sending"
  const replying = status === "replying"
  const stopping = status === "stopping"
  const waiting = replying || stopping
  const contentId = useId()
  const modelId = useId()
  const [clientErrors, setClientErrors] = useState<FieldErrors<ComposerField>>(
    {}
  )
  const errors = { ...serverErrors, ...clientErrors }

  function change(next: ComposerValues) {
    setClientErrors({})
    onChange(next)
  }

  function submit() {
    if (sending || waiting || savingModel) return
    const body: SendMessage = { content: values.content.trim() }
    const invalid = schemaErrors<keyof SendMessage>(sendMessageSchema, body)
    setClientErrors(invalid ?? {})
    if (!invalid) onSubmit(body)
  }

  return (
    <form
      noValidate
      aria-label="New message"
      aria-busy={sending || stopping}
      data-slot="chat-composer"
      className="flex flex-col rounded-xl border border-border bg-card"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <div className="flex flex-col gap-2 p-4">
        <Label htmlFor={contentId}>Message</Label>
        <Textarea
          ref={inputRef}
          id={contentId}
          name="content"
          rows={3}
          className="min-h-24"
          placeholder="Which projects are still active?"
          value={values.content}
          disabled={sending}
          onChange={(event) =>
            change({ ...values, content: event.target.value })
          }
          onKeyDown={(event) => {
            if (event.key !== "Enter" || entersALine(event)) return
            event.preventDefault()
            submit()
          }}
          aria-invalid={errors.content ? true : undefined}
          aria-describedby={`${contentId}-hint`}
        />
        {errors.content ? (
          <FieldMessage id={`${contentId}-hint`} error>
            {errors.content}
          </FieldMessage>
        ) : (
          <FieldMessage id={`${contentId}-hint`}>
            <span data-numeric>
              {formatCount(values.content.length)} of{" "}
              {formatCount(CHAT_MESSAGE_MAX_LENGTH)}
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
            disabled={sending || waiting || savingModel}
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
            data-slot="chat-allowance"
            className="type-label text-muted-foreground sm:pb-2"
          >
            <span data-numeric>{formatCount(monthlyLimit)}</span> messages a
            month on your plan
          </p>
        )}
        {waiting ? (
          <Button
            type="button"
            variant="outline"
            disabled={stopping}
            className="ml-auto"
            onClick={onStop}
          >
            <SquareIcon aria-hidden data-icon="inline-start" />
            {stopping ? "Stopping…" : "Stop"}
          </Button>
        ) : (
          <Button
            type="submit"
            disabled={sending || savingModel}
            className="ml-auto"
          >
            {sending ? "Sending…" : "Send"}
          </Button>
        )}
        {/* On a line of its own below the row, so the action keeps its place. */}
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
 * In the composer's place below its floor: the reader can read every
 * conversation, and is told whom to ask to take part (`whoMay`).
 */
export function ChatComposerReadOnly() {
  return (
    <p
      data-slot="chat-read-only"
      className="rounded-lg border border-border bg-muted/40 px-3 py-2 type-body text-foreground"
    >
      Your role can read conversations. Ask {whoMay("chatWithAi")} to send a
      message.
    </p>
  )
}
