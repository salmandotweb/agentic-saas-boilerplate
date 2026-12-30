import { z } from "zod"

import {
  type ChatStreamEvent,
  MESSAGE_ROLE,
  MESSAGE_STATE,
  TOOL_CALL_STATE,
} from "../constants/enums.js"
import { ID_PREFIXES } from "../types/ids.js"
import { idSchema, pageQuerySchema, timestampSchema } from "./common.js"

/** The longest message a Member sends, in characters. */
export const CHAT_MESSAGE_MAX_LENGTH = 8_000

/** A run of the message's text. */
export const textPartSchema = z.strictObject({
  type: z.literal("text"),
  text: z.string(),
})
export type TextPart = z.infer<typeof textPartSchema>

/**
 * One tool call inside a reply (scope 11): what the model asked for, and how
 * it went. `title` and `summary` are the tool's own words for a reader; the
 * tool's raw output goes to the model and is never kept.
 */
export const toolCallPartSchema = z.strictObject({
  type: z.literal("tool_call"),
  /** The call's id within its reply. */
  id: z.string(),
  /** The tool's registered name (`list_projects`). */
  name: z.string(),
  /** What the tool does, for a reader ("Look up projects"). */
  title: z.string(),
  /** The arguments the model passed. */
  input: z.record(z.string(), z.unknown()),
  state: z.enum(TOOL_CALL_STATE),
  /** How it went, in a sentence; null while it runs. */
  summary: z.string().nullable(),
})
export type ToolCallPart = z.infer<typeof toolCallPartSchema>

/** A message in order: its text, and the tool calls between it. */
export const messagePartSchema = z.discriminatedUnion("type", [
  textPartSchema,
  toolCallPartSchema,
])
export type MessagePart = z.infer<typeof messagePartSchema>

/**
 * One turn of a conversation (scope 11): a Member's message, or the model's
 * reply to it. The `messages` table's columns a reader may see, with prefixed
 * ids.
 */
export const messageSchema = z.strictObject({
  id: idSchema(ID_PREFIXES.message),
  workspace_id: idSchema(ID_PREFIXES.workspace),
  conversation_id: idSchema(ID_PREFIXES.conversation),
  role: z.enum(MESSAGE_ROLE),
  state: z.enum(MESSAGE_STATE),
  parts: z.array(messagePartSchema),
  /** The `provider:model` binding a reply ran on; null for a Member's message. */
  model: z.string().nullable(),
  /** Why a reply failed, in words the reader can act on; null otherwise. */
  failure: z.string().nullable(),
  /** What the provider billed across the reply's steps; null until known. */
  input_tokens: z.number().int().nonnegative().nullable(),
  output_tokens: z.number().int().nonnegative().nullable(),
  /** The message a reply answers; null for a Member's message. */
  reply_to: idSchema(ID_PREFIXES.message).nullable(),
  /**
   * Who sent it — for a reply, the Member it answers, whose permissions its
   * tools ran with. Null once that account is gone.
   */
  created_by: idSchema(ID_PREFIXES.user).nullable(),
  created_at: timestampSchema,
  /** When it settled; null while a reply is queued or streaming. */
  completed_at: timestampSchema.nullable(),
})
export type Message = z.infer<typeof messageSchema>

/** `POST /conversations/:conversationId/messages`: the message's text. */
export const sendMessageSchema = z.strictObject({
  content: z
    .string()
    .trim()
    .min(1, "Write a message.")
    // `message.test.ts` holds the sentence to the constant.
    .max(CHAT_MESSAGE_MAX_LENGTH, "Keep the message under 8,000 characters."),
})
export type SendMessage = z.infer<typeof sendMessageSchema>

/** What a send answers: the stored message and the `queued` reply to it. */
export const sentMessageSchema = z.strictObject({
  message: messageSchema,
  reply: messageSchema,
})
export type SentMessage = z.infer<typeof sentMessageSchema>

/** `GET /conversations/:conversationId/messages`: oldest first. */
export const listMessagesQuerySchema = pageQuerySchema
export type ListMessagesQuery = z.infer<typeof listMessagesQuerySchema>

/**
 * `GET /messages/:messageId/stream`: the position to carry on from — the
 * `id` of the last event a reader has, 0 or absent for the whole reply.
 */
export const streamMessageQuerySchema = z.strictObject({
  after: z.coerce.number().int().nonnegative().optional(),
})
export type StreamMessageQuery = z.infer<typeof streamMessageQuerySchema>

/**
 * The data of each event of a reply's stream (ADR-014), by event name. The
 * stored ones are the payload of a `message_chunks` row.
 */
export const chatStreamDataSchemas = {
  text: z.strictObject({ delta: z.string() }),
  tool_call: z.strictObject({
    id: z.string(),
    name: z.string(),
    title: z.string(),
    input: z.record(z.string(), z.unknown()),
  }),
  tool_result: z.strictObject({
    id: z.string(),
    state: z.enum(["succeeded", "failed"]),
    summary: z.string(),
  }),
  reset: z.strictObject({}),
  done: z.strictObject({ message: messageSchema }),
} as const satisfies Record<ChatStreamEvent, z.ZodType>

export type ChatStreamData = {
  [E in ChatStreamEvent]: z.infer<(typeof chatStreamDataSchemas)[E]>
}

/** One event of a stream, as a reader holds it once parsed. */
export type ChatStreamFrame = {
  [E in ChatStreamEvent]: { event: E; data: ChatStreamData[E] }
}[ChatStreamEvent]

/** The events that change a reply's parts while it is being written. */
export type ChatPartEvent = Exclude<
  ChatStreamFrame,
  { event: "done" } | { event: "reset" }
>

/**
 * `parts` after one stream event — the one place a reply's parts are built,
 * so what the worker stores and what a page accumulated from the stream are
 * the same list. Text joins the text part it follows; a tool call opens a
 * part that its result closes. Pure: returns a new list.
 */
export function applyChatPartEvent(
  parts: readonly MessagePart[],
  frame: ChatPartEvent
): MessagePart[] {
  if (frame.event === "text") {
    if (frame.data.delta.length === 0) return [...parts]
    const last = parts.at(-1)
    if (last?.type === "text") {
      return [
        ...parts.slice(0, -1),
        { type: "text", text: last.text + frame.data.delta },
      ]
    }
    return [...parts, { type: "text", text: frame.data.delta }]
  }
  if (frame.event === "tool_call") {
    return [
      ...parts,
      {
        type: "tool_call",
        id: frame.data.id,
        name: frame.data.name,
        title: frame.data.title,
        input: frame.data.input,
        state: "running",
        summary: null,
      },
    ]
  }
  return parts.map((part) =>
    part.type === "tool_call" && part.id === frame.data.id
      ? { ...part, state: frame.data.state, summary: frame.data.summary }
      : part
  )
}

/** A message's text alone, its tool calls left out. */
export function messageText(parts: readonly MessagePart[]): string {
  return parts
    .filter((part): part is TextPart => part.type === "text")
    .map((part) => part.text)
    .join("\n\n")
}
