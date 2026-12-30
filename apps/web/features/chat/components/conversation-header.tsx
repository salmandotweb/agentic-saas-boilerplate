"use client"

import {
  type Conversation,
  CONVERSATION_TITLE_MAX_LENGTH,
  updateConversationSchema,
} from "@acme/shared/schemas"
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
import { PageHeader } from "@acme/ui/components/page-header"
import { type FormEvent, useId, useState } from "react"

import { DangerConfirm } from "@/components/danger-zone"
import { FieldMessage } from "@/components/settings-section"
import { Timestamp } from "@/components/timestamp"
import { FormFailure } from "@/features/auth/components/auth-form"
import { schemaErrors } from "@/features/auth/form-errors"

import {
  type ChatPeople,
  confirmName,
  conversationTitle,
  type RenameField,
  startedBy,
} from "../chat"

/** What deleting does, as the dialog states it — only what the API does. */
export const DELETE_CONSEQUENCE =
  "Permanently deletes it and every message in it, for everyone. This can't be undone."

/** Where the rename stands, and why the last one was refused. */
export type RenameWrite = {
  status: "idle" | "saving"
  /** The API's sentence about the title (`422`), shown under it. */
  titleError: string | null
  /** Any other refusal, shown above the buttons. */
  failure: string | null
}

/** Where the delete stands, and why the last one was refused. */
export type DeleteWrite = { pending: boolean; failure: string | null }

/**
 * The top of a conversation's page (scope 11): its title, who started it and
 * when, and — for `member` and above — its two actions, each behind a
 * dialog: `Rename`, and the delete through `DangerConfirm`, which asks for
 * the conversation's name since nothing brings its messages back. A viewer
 * gets neither; the composer's place says whom to ask. Pure: the container
 * writes.
 */
export function ConversationHeader({
  conversation,
  people,
  viewerId,
  canChat,
  rename,
  remove,
  onRename,
  onDelete,
  onDismiss,
}: {
  conversation: Conversation
  /** The Workspace's Members by user id, for who started it. */
  people: ChatPeople
  /** The reader's own user id. */
  viewerId: string
  /** The reader may write: the header offers the rename and the delete. */
  canChat: boolean
  rename: RenameWrite
  remove: DeleteWrite
  /** Resolves once the title is saved; rejects with `rename` saying why. */
  onRename: (body: { title: string }) => Promise<unknown>
  onDelete: () => Promise<unknown>
  /** A dialog closed: forget the failure it showed. */
  onDismiss: () => void
}) {
  const title = conversationTitle(conversation)
  return (
    <PageHeader
      eyebrow="Conversation"
      title={<span className="break-words">{title}</span>}
      description={
        <>
          {startedBy(conversation, people, viewerId)} ·{" "}
          <Timestamp iso={conversation.created_at} />
        </>
      }
      actions={
        canChat ? (
          <>
            <RenameConversation
              // A saved title is the next rename's starting point.
              key={title}
              title={conversation.title ?? ""}
              status={rename.status}
              titleError={rename.titleError}
              failure={rename.failure}
              onRename={onRename}
              onClose={onDismiss}
            />
            <DangerConfirm
              trigger="Delete conversation…"
              title="Delete this conversation?"
              consequence={DELETE_CONSEQUENCE}
              typedName={confirmName(conversation)}
              confirmLabel="Delete conversation"
              pendingLabel="Deleting…"
              pending={remove.pending}
              failure={remove.failure}
              onConfirm={onDelete}
              onClose={onDismiss}
            />
          </>
        ) : null
      }
    />
  )
}

/**
 * `Rename` and its dialog: the title, checked against the API's own schema
 * before anything is sent. The dialog closes once the rename has landed and
 * stays open, saying why, when it is refused.
 */
function RenameConversation({
  title,
  status,
  titleError,
  failure,
  onRename,
  onClose,
}: {
  /** The title as it stands; empty before the conversation has one. */
  title: string
  status: RenameWrite["status"]
  titleError: string | null
  failure: string | null
  onRename: (body: { title: string }) => Promise<unknown>
  onClose: () => void
}) {
  const saving = status === "saving"
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState(title)
  const [clientError, setClientError] = useState<string | null>(null)
  const inputId = useId()
  const error = clientError ?? titleError

  function change(next: boolean) {
    if (saving) return
    setOpen(next)
    if (!next) {
      setValue(title)
      setClientError(null)
      onClose()
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    const body = { title: value.trim() }
    const invalid = schemaErrors<RenameField>(updateConversationSchema, body)
    setClientError(invalid?.title ?? null)
    if (invalid) return
    try {
      await onRename(body)
      setOpen(false)
    } catch {
      // `titleError` or `failure` explains it; the dialog stays open.
    }
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        Rename
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form
          noValidate
          onSubmit={submit}
          aria-busy={saving}
          className="flex flex-col gap-4"
        >
          <DialogHeader>
            <DialogTitle>Rename conversation</DialogTitle>
            <DialogDescription>
              Everyone in the workspace sees this title in the list.
            </DialogDescription>
          </DialogHeader>

          <FormFailure failure={failure} />

          <div className="flex flex-col gap-2">
            <Label htmlFor={inputId}>Title</Label>
            <Input
              id={inputId}
              name="title"
              autoComplete="off"
              maxLength={CONVERSATION_TITLE_MAX_LENGTH}
              value={value}
              disabled={saving}
              onChange={(event) => {
                setValue(event.target.value)
                setClientError(null)
              }}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${inputId}-error` : undefined}
            />
            {error ? (
              <FieldMessage id={`${inputId}-error`} error>
                {error}
              </FieldMessage>
            ) : null}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => change(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save title"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
