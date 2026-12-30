"use client"

import { IDEMPOTENCY_KEY_HEADER } from "@acme/shared/constants"
import type { ModelChoice } from "@acme/shared/constants/models"
import type {
  Conversation,
  Message,
  SendMessage,
  SentMessage,
  UpdateConversation,
} from "@acme/shared/schemas"
import {
  type InfiniteData,
  infiniteQueryOptions,
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query"
import { type RefObject, useRef } from "react"

import { api, apiData, type CursorPage, newIdempotencyKey } from "@/lib/api"

import { withMessage, withoutConversation, withReplacedReply } from "../chat"
import { chatKeys } from "../keys"
import { readConversation, readConversations, readMessages } from "../read"

type ConversationPages = InfiniteData<CursorPage<Conversation>, string | null>

/**
 * The active Workspace's conversations, the most recently active first
 * (scope 11): the first page is the server's, each older one follows the
 * last page's cursor.
 */
export function conversationsOptions(
  workspaceId: string,
  firstPage: CursorPage<Conversation>
) {
  return infiniteQueryOptions({
    queryKey: chatKeys.list(workspaceId),
    queryFn: ({ pageParam, signal }) =>
      readConversations(workspaceId, pageParam, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => (last.has_more ? last.next_cursor : undefined),
    initialData: { pages: [firstPage], pageParams: [null] },
  })
}

/** One conversation, from the server's read of it. */
export function conversationOptions(conversation: Conversation) {
  return queryOptions({
    queryKey: chatKeys.conversation(conversation.id),
    queryFn: ({ signal }) => readConversation(conversation.id, { signal }),
    initialData: conversation,
  })
}

/** A conversation's messages, oldest first, from the server's read of them. */
export function messagesOptions(conversationId: string, messages: Message[]) {
  return queryOptions({
    queryKey: chatKeys.messages(conversationId),
    queryFn: ({ signal }) => readMessages(conversationId, { signal }),
    initialData: messages,
  })
}

/** The last request a write sent, and the key it carried. */
type SentKey = { request: string; key: string } | null

/**
 * The `Idempotency-Key` for `request` (architecture 04 § Idempotency): the
 * same request again — after a lost connection or a timeout — carries the
 * key it had, so what was stored is answered again rather than stored
 * twice; another request mints a new one, and so does the same one after it
 * succeeded, once its hook has cleared `sent`.
 */
function keyFor(sent: RefObject<SentKey>, request: unknown): string {
  const serialized = JSON.stringify(request)
  if (sent.current?.request !== serialized) {
    sent.current = { request: serialized, key: newIdempotencyKey() }
  }
  return sent.current.key
}

function postMessage(conversationId: string, body: SendMessage, key: string) {
  return apiData<SentMessage>(`/conversations/${conversationId}/messages`, {
    method: "POST",
    body,
    headers: { [IDEMPOTENCY_KEY_HEADER]: key },
  })
}

/** What starting a conversation takes: its first message, and its model. */
export type StartConversation = SendMessage & { model: ModelChoice }

/**
 * Starting a conversation from `/chat` — `member` and above: `POST
 * /workspaces/:workspaceId/conversations` on the chosen model, then its
 * first message. The two are one action to the reader, so a message the API
 * refuses — the allowance, a model this deployment cannot run — leaves the
 * conversation it made to be used by the next try, on another model if the
 * picker moved (`PATCH`), rather than making one more each time. Nothing is
 * cached for the page it opens: the first message gives the conversation its
 * title, so the row held here is already out of date, and that page reads
 * its own.
 */
export function useStartConversation(workspaceId: string) {
  const queryClient = useQueryClient()
  // The conversation an earlier try made, whose message was then refused.
  const made = useRef<Conversation | null>(null)
  const created = useRef<SentKey>(null)
  const posted = useRef<SentKey>(null)

  return useMutation({
    mutationFn: async ({ content, model }: StartConversation) => {
      let conversation = made.current
      if (!conversation) {
        conversation = await apiData<Conversation>(
          `/workspaces/${workspaceId}/conversations`,
          {
            method: "POST",
            body: { model },
            headers: { [IDEMPOTENCY_KEY_HEADER]: keyFor(created, { model }) },
          }
        )
      } else if (conversation.model !== model) {
        conversation = await apiData<Conversation>(
          `/conversations/${conversation.id}`,
          { method: "PATCH", body: { model } satisfies UpdateConversation }
        )
      }
      made.current = conversation
      const sent = await postMessage(
        conversation.id,
        { content },
        keyFor(posted, { conversation: conversation.id, content })
      )
      return { conversation, sent }
    },
    onSuccess: () => {
      made.current = null
      created.current = null
      posted.current = null
      void queryClient.invalidateQueries({ queryKey: chatKeys.lists() })
    },
  })
}

/**
 * `POST /conversations/:conversationId/messages` — `member` and above. The
 * API answers at once with the stored message and its `queued` reply, which
 * both join the transcript; the reply's stream is then followed
 * (`useReplyStream`).
 */
export function useSendMessage(conversationId: string) {
  const queryClient = useQueryClient()
  const posted = useRef<SentKey>(null)

  return useMutation({
    mutationFn: (body: SendMessage) =>
      postMessage(conversationId, body, keyFor(posted, body)),
    onSuccess: ({ message, reply }) => {
      posted.current = null
      queryClient.setQueryData<Message[]>(
        chatKeys.messages(conversationId),
        (messages) => withMessage(withMessage(messages, message), reply)
      )
      // A first message gives the conversation its title, and every one
      // moves it up the list.
      void queryClient.invalidateQueries({
        queryKey: chatKeys.conversation(conversationId),
      })
      void queryClient.invalidateQueries({ queryKey: chatKeys.lists() })
    },
  })
}

/**
 * `POST /messages/:messageId/cancel`: `Stop`. A queued reply comes back
 * `cancelled`; one being written settles within about a second, and its
 * open stream then delivers the stopped message (`done`).
 */
export function useCancelReply(conversationId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (messageId: string) =>
      apiData<Message>(`/messages/${messageId}/cancel`, { method: "POST" }),
    onSuccess: (message) => {
      queryClient.setQueryData<Message[]>(
        chatKeys.messages(conversationId),
        (messages) => withMessage(messages, message)
      )
    },
  })
}

/**
 * `POST /messages/:messageId/retry`: `Try again` on the conversation's last
 * reply, failed or stopped. The new `queued` reply takes its place in the
 * transcript; the allowance and the provider are checked as for a send.
 */
export function useRetryReply(conversationId: string) {
  const queryClient = useQueryClient()
  const asked = useRef<SentKey>(null)

  return useMutation({
    mutationFn: (messageId: string) =>
      apiData<Message>(`/messages/${messageId}/retry`, {
        method: "POST",
        headers: { [IDEMPOTENCY_KEY_HEADER]: keyFor(asked, messageId) },
      }),
    onSuccess: (reply, replacedId) => {
      asked.current = null
      queryClient.setQueryData<Message[]>(
        chatKeys.messages(conversationId),
        (messages) => withReplacedReply(messages, replacedId, reply)
      )
    },
  })
}

/**
 * `PATCH /conversations/:conversationId`: a new title, or the model its next
 * replies run on. The row the API answers with replaces the one held.
 */
export function useUpdateConversation(conversationId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: UpdateConversation) =>
      apiData<Conversation>(`/conversations/${conversationId}`, {
        method: "PATCH",
        body,
      }),
    onSuccess: (conversation) => {
      queryClient.setQueryData(
        chatKeys.conversation(conversation.id),
        conversation
      )
      void queryClient.invalidateQueries({ queryKey: chatKeys.lists() })
    },
  })
}

/**
 * `DELETE /conversations/:conversationId`: every message's text goes with
 * it. The list drops its row at once; the page it was on is left by the
 * caller.
 */
export function useDeleteConversation(conversation: Conversation) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      api<void>(`/conversations/${conversation.id}`, { method: "DELETE" }),
    onSuccess: () => {
      queryClient.setQueryData<ConversationPages>(
        chatKeys.list(conversation.workspace_id),
        (data) => withoutConversation(data, conversation.id)
      )
      void queryClient.invalidateQueries({ queryKey: chatKeys.lists() })
    },
  })
}
