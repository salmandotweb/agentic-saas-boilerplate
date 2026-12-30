"use client"

import { DEFAULT_MODEL_BINDING } from "@acme/shared/constants/models"
import type { Conversation } from "@acme/shared/schemas"
import { useInfiniteQuery } from "@tanstack/react-query"
import { useRouter } from "next/navigation"
import { type RefObject, useRef, useState, useTransition } from "react"

import { modelLabel } from "@/features/ai/generations"
import { problemDetail } from "@/features/auth/problem"
import type { CursorPage } from "@/lib/api"
import { failureOf } from "@/lib/failure"
import { conversationPath } from "@/lib/routes"

import {
  type ChatPeople,
  composerRefusal,
  conversationsState,
  modelChoice,
} from "../chat"
import { conversationsOptions, useStartConversation } from "../hooks/use-chat"
import {
  ChatComposer,
  ChatComposerReadOnly,
  type ComposerValues,
} from "./chat-composer"
import { ConversationList } from "./conversation-list"

/**
 * The chat page's client half (scope 11): the composer for `member` and up,
 * its note for a viewer, and the Workspace's conversations below — the first
 * page the server's, older ones on request. Sending starts a conversation
 * and opens it.
 */
export function ChatHome({
  workspaceId,
  viewerId,
  canChat,
  monthlyLimit,
  people,
  firstPage,
}: {
  workspaceId: string
  /** The reader's own user id. */
  viewerId: string
  /** At or above the floor for taking part (`roleAllows`). */
  canChat: boolean
  /** The envelope's `limits.chatMessagesPerMonth`. */
  monthlyLimit: number | null
  /** The Workspace's Members by user id, for who started each one. */
  people: ChatPeople
  firstPage: CursorPage<Conversation>
}) {
  const query = useInfiniteQuery(conversationsOptions(workspaceId, firstPage))
  const conversations = query.data.pages.flatMap((page) => page.data)
  const messageField = useRef<HTMLTextAreaElement>(null)

  return (
    <div className="flex flex-col gap-8">
      {canChat ? (
        <StartComposer
          workspaceId={workspaceId}
          monthlyLimit={monthlyLimit}
          messageField={messageField}
        />
      ) : (
        <ChatComposerReadOnly />
      )}
      <ConversationList
        conversations={conversations}
        status={conversationsState(query)}
        failure={
          query.isError && conversations.length === 0
            ? failureOf(query.error)
            : null
        }
        people={people}
        viewerId={viewerId}
        canChat={canChat}
        hasMore={query.hasNextPage}
        loadingMore={query.isFetchingNextPage}
        moreFailure={
          query.isFetchNextPageError ? problemDetail(query.error) : null
        }
        onRetry={() => void query.refetch()}
        onLoadMore={() => void query.fetchNextPage()}
        onCompose={() => messageField.current?.focus()}
      />
    </div>
  )
}

/**
 * The composer with its write: a conversation on the chosen model, its first
 * message, then its page. The composer says "Sending…" until that page has
 * landed, so nothing can be sent twice meanwhile. An edit clears the last
 * refusal, which was about what was sent.
 */
function StartComposer({
  workspaceId,
  monthlyLimit,
  messageField,
}: {
  workspaceId: string
  monthlyLimit: number | null
  messageField: RefObject<HTMLTextAreaElement | null>
}) {
  const router = useRouter()
  const start = useStartConversation(workspaceId)
  const [opening, startOpening] = useTransition()
  const [values, setValues] = useState<ComposerValues>({
    content: "",
    model: DEFAULT_MODEL_BINDING,
  })
  const refusal = composerRefusal(start.error)
  const refusedModel = start.variables?.model

  return (
    <ChatComposer
      values={values}
      status={start.isPending || opening ? "sending" : "idle"}
      failure={refusal.failure}
      serverErrors={refusal.serverErrors}
      planLimit={refusal.planLimit}
      unavailableModel={
        refusal.unavailable && refusedModel ? modelLabel(refusedModel) : null
      }
      monthlyLimit={monthlyLimit}
      inputRef={messageField}
      onChange={(next) => {
        setValues(next)
        if (start.isError) start.reset()
      }}
      onSubmit={(body) =>
        start.mutate(
          {
            ...body,
            model: modelChoice(values.model) ?? DEFAULT_MODEL_BINDING,
          },
          {
            onSuccess: ({ conversation }) =>
              startOpening(() =>
                router.push(conversationPath(conversation.id))
              ),
          }
        )
      }
    />
  )
}
