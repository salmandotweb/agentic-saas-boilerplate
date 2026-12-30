import {
  MESSAGE_IN_FLIGHT_STATES,
  type MessageState,
} from "@acme/shared/constants/enums"
import { MODEL_CHOICES, type ModelChoice } from "@acme/shared/constants/models"
import type {
  Conversation,
  Member,
  Message,
  SendMessage,
} from "@acme/shared/schemas"
import type { PlanLimitReached } from "@acme/shared/types/problem"
import type { InfiniteData } from "@tanstack/react-query"

import { MODEL_REFUSED } from "@/features/ai/generations"
import {
  type FieldErrors,
  serverFieldErrors,
} from "@/features/auth/form-errors"
import { problemDetail } from "@/features/auth/problem"
import { type CursorPage, isApiError, planLimitOf } from "@/lib/api"
import { type ListState, listState } from "@/lib/list-state"

/**
 * The chat pages' pure parts (scope 11): how a conversation and a message's
 * author read, which reply is still being written, what a list holds once a
 * conversation moves, and where a refused request is said. The views and the
 * containers share them; nothing here fetches.
 */

/** Conversations per page: the server's first, and each older one. */
export const CONVERSATIONS_PAGE_SIZE = 20

/** What a conversation is called before its first message gives it a title. */
export const UNTITLED_CONVERSATION = "New conversation"

/** A conversation's title as every screen shows it. */
export function conversationTitle(
  conversation: Pick<Conversation, "title">
): string {
  return conversation.title ?? UNTITLED_CONVERSATION
}

/**
 * The names a transcript and a list put on a `created_by`: user id → name,
 * for the Workspace's Members as the page's server read found them. Names
 * only: nothing else about a Member reaches the page.
 */
export type ChatPeople = Readonly<Record<string, string>>

/** The Members' names by user id: all a chat page takes of them. */
export function peopleOf(
  members: readonly Pick<Member, "user_id" | "name">[]
): ChatPeople {
  return Object.fromEntries(
    members.map((member) => [member.user_id, member.name])
  )
}

/**
 * `binding` as one of the models on offer, or null for one the list no
 * longer has — a conversation keeps the model it was started on.
 */
export function modelChoice(binding: string): ModelChoice | null {
  return (
    MODEL_CHOICES.find((choice) => choice.binding === binding)?.binding ?? null
  )
}

/** Who the model's replies are from, wherever one is named. */
export const ASSISTANT_NAME = "Assistant"

/** A `created_by` that names no Member any more: removed, or the account gone. */
export const FORMER_MEMBER = "A former member"

/**
 * Who a `created_by` is, to the reader: "You" for themselves, a Member's
 * name, or — the id unknown, or null once the account is gone — a former
 * member.
 */
export function personName(
  userId: string | null,
  people: ChatPeople,
  viewerId: string
): string {
  if (userId === null) return FORMER_MEMBER
  if (userId === viewerId) return "You"
  return people[userId] ?? FORMER_MEMBER
}

/**
 * Who started a conversation, as a line under its title: "Started by you",
 * a Member's name, or a former member once the account is gone.
 */
export function startedBy(
  conversation: Pick<Conversation, "created_by">,
  people: ChatPeople,
  viewerId: string
): string {
  const { created_by: userId } = conversation
  if (userId !== null && userId === viewerId) return "Started by you"
  const name = userId === null ? undefined : people[userId]
  return name ? `Started by ${name}` : "Started by a former member"
}

/**
 * The name `DangerConfirm` asks for before a delete: the title as shown,
 * less the `…` the API ends a title cut from a long first message with,
 * which a keyboard has no key for.
 */
export function confirmName(conversation: Pick<Conversation, "title">): string {
  const name = conversationTitle(conversation).replace(/…$/u, "").trimEnd()
  return name === "" ? UNTITLED_CONVERSATION : name
}

const IN_FLIGHT: readonly MessageState[] = MESSAGE_IN_FLIGHT_STATES

/** A reply still being written: queued, or its text on the way. */
export function isInFlight(message: Pick<Message, "role" | "state">): boolean {
  return message.role === "assistant" && IN_FLIGHT.includes(message.state)
}

/** The reply being written, if any: at most one per conversation. */
export function replyInFlight(messages: readonly Message[]): Message | null {
  return [...messages].reverse().find(isInFlight) ?? null
}

/**
 * The reply `Try again` is offered on: the conversation's last message, when
 * it is a reply that failed or was stopped — the API refuses any other
 * (`409 invalid_state_transition`).
 */
export function retryableReply(messages: readonly Message[]): Message | null {
  const last = messages.at(-1)
  if (!last || last.role !== "assistant") return null
  return last.state === "failed" || last.state === "cancelled" ? last : null
}

/** `messages` with `message` in its place, or at the end when it is new. */
export function withMessage(
  messages: readonly Message[] | undefined,
  message: Message
): Message[] {
  const held = messages ?? []
  return held.some((each) => each.id === message.id)
    ? held.map((each) => (each.id === message.id ? message : each))
    : [...held, message]
}

/**
 * `messages` with `reply` where the reply it replaces stood: a reply that is
 * tried again leaves the transcript and the new one takes its place.
 */
export function withReplacedReply(
  messages: readonly Message[] | undefined,
  replacedId: string,
  reply: Message
): Message[] {
  const held = (messages ?? []).filter(
    (each) => each.id !== reply.id && each.id !== replacedId
  )
  return [...held, reply]
}

type ConversationPages<Param> = InfiniteData<CursorPage<Conversation>, Param>

/** The list without the conversation `conversationId` names. */
export function withoutConversation<Param>(
  data: ConversationPages<Param> | undefined,
  conversationId: string
): ConversationPages<Param> | undefined {
  if (!data) return data
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      data: page.data.filter((item) => item.id !== conversationId),
    })),
  }
}

/**
 * The list's state (`listState`) over every page the query holds: a failed
 * read with nothing to show is its failure, never its empty state.
 */
export function conversationsState(query: {
  data: InfiniteData<CursorPage<Conversation>, unknown> | undefined
  isError: boolean
}): ListState {
  return listState({
    data: query.data?.pages.flatMap((page) => page.data),
    isError: query.isError,
  })
}

/** The composer's fields: the message, and the model its reply runs on. */
export type ComposerField = keyof SendMessage | "model"

const FIELDS: readonly ComposerField[] = ["content", "model"]

/**
 * Why a conversation's delete was refused, in the API's own sentence: a
 * reply still being written (`409 invalid_state_transition`) says to stop it
 * or wait.
 */
export function deleteFailure(error: unknown): string | null {
  return error ? problemDetail(error) : null
}

/** The rename dialog's one field. */
export type RenameField = "title"

const RENAME_FIELDS: readonly RenameField[] = ["title"]

/** Where a refused rename is said: under the title, or above the button. */
export function renameRefusal(error: unknown): {
  titleError: string | null
  failure: string | null
} {
  if (!error) return { titleError: null, failure: null }
  const { title } = serverFieldErrors(error, RENAME_FIELDS)
  return title
    ? { titleError: title, failure: null }
    : { titleError: null, failure: problemDetail(error) }
}

/**
 * Where the composer says why a message or a retry was refused, each in one
 * place: the month's allowance as `PlanLimitNotice` (scope 06), a model this
 * deployment cannot run as its own notice, a `422` under its field, anything
 * else above the button in the API's own sentence — a `409
 * invalid_state_transition` says which state the request met: a reply still
 * being written, or one that can no longer be tried again.
 */
export interface ComposerRefusal {
  planLimit: PlanLimitReached | null
  unavailable: boolean
  serverErrors: FieldErrors<ComposerField>
  failure: string | null
}

const NO_REFUSAL: ComposerRefusal = {
  planLimit: null,
  unavailable: false,
  serverErrors: {},
  failure: null,
}

export function composerRefusal(error: unknown): ComposerRefusal {
  if (!error) return NO_REFUSAL
  const limit = planLimitOf(error)
  if (limit) return { ...NO_REFUSAL, planLimit: limit }
  if (isApiError(error, "provider_unavailable")) {
    return { ...NO_REFUSAL, unavailable: true }
  }
  const serverErrors = serverFieldErrors(error, FIELDS)
  if (serverErrors.model) serverErrors.model = MODEL_REFUSED
  if (Object.keys(serverErrors).length > 0) {
    return { ...NO_REFUSAL, serverErrors }
  }
  return { ...NO_REFUSAL, failure: problemDetail(error) }
}
