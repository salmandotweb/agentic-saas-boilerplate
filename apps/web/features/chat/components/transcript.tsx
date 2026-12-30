"use client"

import type { Message, MessagePart, ToolCallPart } from "@acme/shared/schemas"
import { messageText } from "@acme/shared/schemas"
import { Button } from "@acme/ui/components/button"
import { cn } from "@acme/ui/lib/utils"
import {
  BrainCircuitIcon,
  CheckIcon,
  ChevronDownIcon,
  CircleAlertIcon,
  LoaderCircleIcon,
} from "lucide-react"
import { useId, useState } from "react"

import { Timestamp } from "@/components/timestamp"
import { modelLabel } from "@/features/ai/generations"

import {
  ASSISTANT_NAME,
  type ChatPeople,
  isInFlight,
  personName,
  retryableReply,
} from "../chat"
import type { ReplyStream } from "../hooks/use-reply-stream"

/** A failed reply the API gave no reason for. */
const NO_REASON = "The reply could not be written."

/**
 * A conversation's messages, oldest first (scope 11): each Member's message
 * under their name, and each reply under the assistant's — its text as
 * plain lines, and every tool call a row between them that says what was
 * looked up and how it went, opening to what it was asked. The reply being
 * written shows what its stream has delivered, with a caret after its last
 * word; a stream that dropped says so quietly while it picks itself up, and
 * one that gave up offers `Reconnect`. A failed reply says why and a stopped
 * one that it was stopped; the conversation's last, in either state, offers
 * `Try again` to a reader who may write. Pure: the container reads, follows
 * the stream and writes.
 */
export function Transcript({
  messages,
  stream = null,
  people,
  viewerId,
  canChat,
  retrying = false,
  onRetry,
  onReconnect,
}: {
  messages: readonly Message[]
  /** What the stream of the reply in flight has shown, and where it stands. */
  stream?: ReplyStream | null
  /** The Workspace's Members by user id, for each message's author. */
  people: ChatPeople
  /** The reader's own user id: their messages say "You". */
  viewerId: string
  /** The reader may write: a failed or stopped reply offers `Try again`. */
  canChat: boolean
  /** `Try again` was pressed and its request is on the way. */
  retrying?: boolean
  onRetry: (messageId: string) => void
  /** Opens a stream that gave up again. */
  onReconnect: () => void
}) {
  const retryable = canChat ? retryableReply(messages) : null
  return (
    <ol aria-label="Messages" className="flex flex-col gap-6">
      {messages.map((message) =>
        message.role === "assistant" ? (
          <Reply
            key={message.id}
            message={message}
            stream={stream}
            retry={
              retryable?.id === message.id
                ? { pending: retrying, run: () => onRetry(message.id) }
                : null
            }
            onReconnect={onReconnect}
          />
        ) : (
          <li
            key={message.id}
            data-slot="message"
            data-role={message.role}
            className="flex flex-col gap-2"
          >
            <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="text-sm font-medium text-foreground">
                {personName(message.created_by, people, viewerId)}
              </span>
              <span className="type-label text-muted-foreground">
                <Timestamp iso={message.created_at} precision="minute" />
              </span>
            </p>
            <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 type-body break-words whitespace-pre-wrap text-foreground">
              {messageText(message.parts)}
            </p>
          </li>
        )
      )}
    </ol>
  )
}

/**
 * One reply. While it is being written its parts are the stream's — the
 * stored message has none until it settles — and the line under them says
 * what is happening where no part does: nothing written yet, or a tool call
 * finished and the next words still to come.
 */
function Reply({
  message,
  stream,
  retry,
  onReconnect,
}: {
  message: Message
  stream: ReplyStream | null
  /** `Try again`, when this is the reply it is offered on. */
  retry: { pending: boolean; run: () => void } | null
  onReconnect: () => void
}) {
  const writing = isInFlight(message)
  // The stream is this reply's, and still has something to say about it.
  const following = writing && stream !== null && stream.replyId === message.id
  const parts = following ? stream.parts : message.parts
  const last = parts.at(-1)

  return (
    <li
      data-slot="message"
      data-role={message.role}
      data-state={message.state}
      aria-busy={writing}
      className="flex flex-col gap-3"
    >
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <BrainCircuitIcon
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
        />
        <span className="text-sm font-medium text-foreground">
          {ASSISTANT_NAME}
        </span>
        {message.model ? (
          <span className="type-label text-muted-foreground">
            {modelLabel(message.model)}
          </span>
        ) : null}
        {message.completed_at ? (
          <span className="type-label text-muted-foreground">
            <Timestamp iso={message.completed_at} precision="minute" />
          </span>
        ) : null}
      </p>

      {parts.map((part, index) =>
        part.type === "text" ? (
          <p
            key={index}
            data-slot="reply-text"
            className="type-body break-words whitespace-pre-wrap text-foreground"
          >
            {part.text}
            {writing && index === parts.length - 1 ? <Caret /> : null}
          </p>
        ) : (
          <ToolCall key={part.id} part={part} />
        )
      )}

      {writing && !isShowingProgress(last) ? (
        <p
          role="status"
          data-slot="reply-progress"
          className="type-body text-muted-foreground"
        >
          {parts.length === 0 ? "Waiting for the reply…" : "Writing…"}
        </p>
      ) : null}

      {following && stream.status === "reconnecting" ? (
        <p
          role="status"
          data-slot="stream-reconnecting"
          className="type-label text-muted-foreground"
        >
          Reconnecting to the reply…
        </p>
      ) : null}
      {following && stream.status === "failed" ? (
        <div
          role="alert"
          data-slot="stream-failed"
          className="flex flex-wrap items-center gap-x-3 gap-y-2"
        >
          <p className="type-body text-destructive">
            We lost the connection to this reply.
          </p>
          <Button variant="outline" size="sm" onClick={onReconnect}>
            Reconnect
          </Button>
        </div>
      ) : null}

      {message.state === "failed" ? (
        <p role="alert" className="type-body text-destructive">
          {message.failure ?? NO_REASON}
        </p>
      ) : null}
      {message.state === "cancelled" ? (
        <p
          data-slot="reply-stopped"
          className="type-body text-muted-foreground"
        >
          This reply was stopped.
        </p>
      ) : null}
      {retry ? (
        <div>
          <Button
            variant="outline"
            size="sm"
            disabled={retry.pending}
            onClick={retry.run}
          >
            {retry.pending ? "Trying again…" : "Try again"}
          </Button>
        </div>
      ) : null}
    </li>
  )
}

/** Whether the reply's last part already says what is happening. */
function isShowingProgress(last: MessagePart | undefined): boolean {
  if (!last) return false
  // Text carries the caret; a running tool call its own indicator.
  return last.type === "text" || last.state === "running"
}

/** Where the next word will land, while a reply is being written. */
function Caret() {
  return (
    <span
      aria-hidden
      data-slot="reply-caret"
      className="ml-0.5 inline-block h-4 w-0.5 translate-y-0.5 animate-pulse bg-foreground motion-reduce:animate-none"
    />
  )
}

/**
 * One tool call, as a row: what the tool does, then that it is running or
 * how it went, in the tool's own sentence. It opens to the arguments the
 * model passed; the tool's raw output goes to the model and is never kept.
 */
function ToolCall({ part }: { part: ToolCallPart }) {
  const [open, setOpen] = useState(false)
  const inputId = useId()
  const running = part.state === "running"
  const failed = part.state === "failed"

  return (
    <div
      data-slot="tool-call"
      data-state={part.state}
      className="rounded-lg border border-border bg-card"
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? inputId : undefined}
        onClick={() => setOpen((current) => !current)}
        className="flex w-full items-start gap-2.5 rounded-lg px-3 py-2 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
      >
        {running ? (
          <LoaderCircleIcon
            aria-hidden
            className="mt-0.5 size-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
          />
        ) : failed ? (
          <CircleAlertIcon
            aria-hidden
            className="mt-0.5 size-4 shrink-0 text-destructive"
          />
        ) : (
          <CheckIcon
            aria-hidden
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          />
        )}
        <span className="flex min-w-0 flex-1 flex-col gap-x-2 gap-y-0.5 sm:flex-row sm:flex-wrap sm:items-baseline">
          <span className="text-sm font-medium text-foreground">
            {part.title}
          </span>{" "}
          <span className="type-label break-words text-muted-foreground">
            {running ? "Working…" : part.summary}
          </span>
        </span>
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
            open && "rotate-180"
          )}
        />
      </button>
      {open ? (
        <div
          id={inputId}
          data-slot="tool-call-input"
          className="flex flex-col gap-2 border-t border-border px-3 py-2.5"
        >
          <p className="type-label text-muted-foreground">
            What the assistant asked for
          </p>
          <pre className="max-w-full overflow-x-auto rounded-md bg-muted p-3 type-code break-words whitespace-pre-wrap">
            {JSON.stringify(part.input, null, 2)}
          </pre>
        </div>
      ) : null}
    </div>
  )
}
