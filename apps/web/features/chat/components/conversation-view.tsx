"use client"

import type { Conversation, Message } from "@acme/shared/schemas"
import { useQuery } from "@tanstack/react-query"
import { useRouter } from "next/navigation"
import { useEffect, useRef, useState, useTransition } from "react"
import { toast } from "sonner"

import { modelLabel } from "@/features/ai/generations"
import { problemDetail } from "@/features/auth/problem"
import { APP_ROUTES } from "@/lib/routes"

import {
  type ChatPeople,
  composerRefusal,
  deleteFailure,
  modelChoice,
  renameRefusal,
  replyInFlight,
} from "../chat"
import {
  conversationOptions,
  messagesOptions,
  useCancelReply,
  useDeleteConversation,
  useRetryReply,
  useSendMessage,
  useUpdateConversation,
} from "../hooks/use-chat"
import { useReplyStream } from "../hooks/use-reply-stream"
import { ChatComposer, ChatComposerReadOnly } from "./chat-composer"
import { ConversationHeader } from "./conversation-header"
import { Transcript } from "./transcript"

/**
 * A conversation's page, client half (scope 11): its header, the transcript
 * and, under it, the composer for `member` and up or its note for a viewer.
 * The conversation and its messages are the server's read; the reply in
 * flight is followed on its stream, which puts the finished message in the
 * cache, and every write here updates the same two queries. A delete lands
 * on `/chat`.
 */
export function ConversationView({
  conversation: initialConversation,
  messages: initialMessages,
  people,
  viewerId,
  canChat,
  monthlyLimit,
}: {
  conversation: Conversation
  /** Oldest first, replaced replies left out. */
  messages: Message[]
  /** The Workspace's Members by user id, for each message's author. */
  people: ChatPeople
  /** The reader's own user id. */
  viewerId: string
  /** At or above the floor for taking part (`roleAllows`). */
  canChat: boolean
  /** The envelope's `limits.chatMessagesPerMonth`. */
  monthlyLimit: number | null
}) {
  const router = useRouter()
  const { data: conversation } = useQuery(
    conversationOptions(initialConversation)
  )
  const messagesQuery = useQuery(
    messagesOptions(initialConversation.id, initialMessages)
  )
  const messages = messagesQuery.data
  const inFlight = replyInFlight(messages)
  const { stream, reconnect } = useReplyStream(inFlight)

  const send = useSendMessage(conversation.id)
  const cancel = useCancelReply(conversation.id)
  const retry = useRetryReply(conversation.id)
  const rename = useUpdateConversation(conversation.id)
  const changeModel = useUpdateConversation(conversation.id)
  const remove = useDeleteConversation(conversation)
  const [leaving, startLeaving] = useTransition()
  const [content, setContent] = useState("")

  // `Stop` was pressed for the reply in flight: it settles within a moment,
  // and its stream then delivers the stopped message.
  const stopping =
    inFlight !== null &&
    cancel.variables === inFlight.id &&
    (cancel.isPending || cancel.isSuccess)

  // The model the picker shows: the one being saved, then the stored one.
  const model =
    changeModel.isPending && changeModel.variables.model
      ? changeModel.variables.model
      : conversation.model
  const refusal = composerRefusal(send.error ?? retry.error)
  const renamed = renameRefusal(rename.error)
  const stopFailure = cancel.isError ? problemDetail(cancel.error) : null
  const modelFailure = changeModel.isError
    ? problemDetail(changeModel.error)
    : null

  const end = useFollowTheEnd(messages.length, stream?.parts)

  return (
    <div className="flex flex-col gap-8">
      <ConversationHeader
        conversation={conversation}
        people={people}
        viewerId={viewerId}
        canChat={canChat}
        rename={{
          status: rename.isPending ? "saving" : "idle",
          titleError: renamed.titleError,
          failure: renamed.failure,
        }}
        remove={{
          pending: remove.isPending || leaving,
          failure: deleteFailure(remove.error),
        }}
        onRename={async ({ title }) => {
          await rename.mutateAsync({ title })
          // The tab's title is the server's: read it again.
          router.refresh()
        }}
        onDelete={async () => {
          await remove.mutateAsync()
          // Replaced, so Back does not open the page of what is gone; the
          // toast says the delete worked even when it leaves the list empty.
          startLeaving(() => router.replace(APP_ROUTES.chat))
          toast.success("Conversation deleted")
        }}
        onDismiss={() => {
          rename.reset()
          remove.reset()
        }}
      />
      <Transcript
        messages={messages}
        stream={stream}
        people={people}
        viewerId={viewerId}
        canChat={canChat}
        retrying={retry.isPending}
        onRetry={(messageId) => {
          send.reset()
          retry.mutate(messageId)
        }}
        onReconnect={() => {
          // The reply may have settled while the stream was away.
          void messagesQuery.refetch()
          reconnect()
        }}
      />
      {canChat ? (
        <ChatComposer
          values={{ content, model }}
          status={
            send.isPending
              ? "sending"
              : stopping
                ? "stopping"
                : inFlight
                  ? "replying"
                  : "idle"
          }
          failure={refusal.failure ?? stopFailure}
          serverErrors={{
            ...refusal.serverErrors,
            ...(modelFailure ? { model: modelFailure } : {}),
          }}
          planLimit={refusal.planLimit}
          unavailableModel={
            refusal.unavailable ? modelLabel(conversation.model) : null
          }
          monthlyLimit={monthlyLimit}
          savingModel={changeModel.isPending}
          onChange={(next) => {
            setContent(next.content)
            if (send.isError) send.reset()
            if (retry.isError) retry.reset()
            const choice = modelChoice(next.model)
            if (choice && choice !== model)
              changeModel.mutate({ model: choice })
          }}
          onSubmit={(body) => {
            retry.reset()
            send.mutate(body, { onSuccess: () => setContent("") })
          }}
          onStop={() => {
            if (inFlight) cancel.mutate(inFlight.id)
          }}
        />
      ) : (
        <ChatComposerReadOnly />
      )}
      <div ref={end} aria-hidden />
    </div>
  )
}

/**
 * Keeps the end of the page in view as a reply grows, for a reader who is
 * already there: one who scrolled up to read is left where they are. The
 * returned ref goes on an element after the composer; the page opens at it,
 * on the latest message.
 */
function useFollowTheEnd(messageCount: number, streamed: unknown) {
  const end = useRef<HTMLDivElement>(null)
  // Whether the end was on screen when the page last moved.
  const atEnd = useRef(true)

  useEffect(() => {
    const element = end.current
    if (!element || typeof IntersectionObserver === "undefined") return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry) atEnd.current = entry.isIntersecting
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!atEnd.current) return
    end.current?.scrollIntoView?.({ block: "end" })
  }, [messageCount, streamed])

  return end
}
