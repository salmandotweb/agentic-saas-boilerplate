"use client"

import type { Conversation } from "@acme/shared/schemas"
import { Button } from "@acme/ui/components/button"
import { EmptyState } from "@acme/ui/components/empty-state"
import { MessagesSquareIcon } from "lucide-react"
import Link from "next/link"

import { ConceptLink } from "@/components/concept-link"
import { PanelError } from "@/components/panel-error"
import { Timestamp } from "@/components/timestamp"
import { modelLabel } from "@/features/ai/generations"
import { FormFailure } from "@/features/auth/components/auth-form"
import type { Failure } from "@/lib/failure"
import type { ListState } from "@/lib/list-state"
import { conversationPath } from "@/lib/routes"

import { type ChatPeople, conversationTitle, startedBy } from "../chat"

const NO_FAILURE: Failure = { reference: null, refusal: null }

/**
 * The Workspace's conversations, the most recently active first (scope 11):
 * each with its title — a link to its transcript — who started it, the model
 * it runs on and when it was last active. Older ones load below the last.
 * Empty, it says what chat is for and, for a reader who may write, sends
 * them to the composer above. Pure: the container reads and pages.
 */
export function ConversationList({
  conversations,
  status,
  failure = null,
  people,
  viewerId,
  canChat,
  hasMore = false,
  loadingMore = false,
  moreFailure = null,
  onRetry,
  onLoadMore,
  onCompose,
}: {
  conversations: readonly Conversation[]
  /** `listState`'s: a failed read with nothing to show is its failure. */
  status: ListState
  failure?: Failure | null
  /** The Workspace's Members by user id, for who started each one. */
  people: ChatPeople
  /** The reader's own user id: their conversations say "You". */
  viewerId: string
  /** The reader may write: the empty state offers the composer. */
  canChat: boolean
  hasMore?: boolean
  loadingMore?: boolean
  /** Older conversations did not load; the ones shown stand. */
  moreFailure?: string | null
  onRetry: () => void
  onLoadMore: () => void
  /** Sends the reader to the composer's message field. */
  onCompose: () => void
}) {
  if (status === "failed") {
    return (
      <PanelError
        what="Your conversations"
        failure={failure ?? NO_FAILURE}
        onRetry={onRetry}
      />
    )
  }
  if (status === "empty") {
    return (
      <EmptyState
        icon={<MessagesSquareIcon />}
        title="No conversations yet"
        description={
          canChat
            ? "Ask about your workspace and its projects, and read the answer as it is written."
            : "Conversations your team has with the assistant appear here."
        }
        action={
          canChat ? (
            <Button size="sm" onClick={onCompose}>
              Write a message
            </Button>
          ) : null
        }
      >
        <ConceptLink slug="concepts/ai-chat" />
      </EmptyState>
    )
  }

  return (
    <section aria-label="Conversations" className="flex flex-col gap-4">
      <ul className="divide-y divide-border rounded-xl border border-border bg-card">
        {conversations.map((conversation) => (
          <li
            key={conversation.id}
            data-slot="conversation"
            className="flex flex-col gap-x-4 gap-y-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex min-w-0 flex-col gap-1">
              <Link
                href={conversationPath(conversation.id)}
                className="truncate rounded-sm text-sm font-medium text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              >
                {conversationTitle(conversation)}
              </Link>
              {/* Wraps before the model, never mid-name and never cut short. */}
              <p className="type-label text-muted-foreground">
                {startedBy(conversation, people, viewerId)} ·{" "}
                <span className="whitespace-nowrap">
                  {modelLabel(conversation.model)}
                </span>
              </p>
            </div>
            <span className="shrink-0 type-label text-muted-foreground">
              Active <Timestamp iso={conversation.updated_at} />
            </span>
          </li>
        ))}
      </ul>
      {hasMore || moreFailure ? (
        <div className="flex flex-col items-center gap-2">
          <FormFailure failure={moreFailure} />
          <Button
            variant="outline"
            size="sm"
            disabled={loadingMore}
            onClick={onLoadMore}
          >
            {loadingMore
              ? "Loading…"
              : moreFailure
                ? "Try again"
                : "Show older conversations"}
          </Button>
        </div>
      ) : null}
    </section>
  )
}
