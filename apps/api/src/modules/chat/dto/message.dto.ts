import { ApiProperty } from "@nestjs/swagger"
import {
  MESSAGE_ROLE,
  MESSAGE_STATE,
  type MessageRole,
  type MessageState,
} from "@acme/shared/constants/enums"
import type { MessagePart } from "@acme/shared/schemas"
import { ID_PREFIXES } from "@acme/shared/types/ids"

import { wireId, wireIdOrNull } from "../../../common/http/wire-id.js"
import type { Message, SentMessage } from "../messages.service.js"

/**
 * The wire shape of a chat message, `messageSchema` in
 * `@acme/shared/schemas`: the `/conversations/:conversationId/messages` and
 * `/messages/:messageId` routes, and the `done` event of a reply's stream.
 */
export class MessageDto {
  @ApiProperty({ example: "msg_01j9xk3m4np6q7r8s9t0v1w2x3" })
  id!: string

  @ApiProperty({ example: "ws_01j9xk3m4np6q7r8s9t0v1w2x3" })
  workspace_id!: string

  @ApiProperty({ example: "conv_01j9xk3m4np6q7r8s9t0v1w2x3" })
  conversation_id!: string

  @ApiProperty({ enum: MESSAGE_ROLE, example: "assistant" })
  role!: MessageRole

  @ApiProperty({
    enum: MESSAGE_STATE,
    example: "completed",
    description:
      "A member's message is `completed`. A reply is `queued`, then `streaming`, then `completed`, `failed` or `cancelled`.",
  })
  state!: MessageState

  @ApiProperty({
    type: "array",
    items: { type: "object", additionalProperties: true },
    example: [{ type: "text", text: "You have three active projects." }],
    description:
      "The message in order: `text` parts, and `tool_call` parts with `id`, `name`, `title`, `input`, `state` and `summary` (`messagePartSchema`).",
  })
  parts!: MessagePart[]

  @ApiProperty({
    nullable: true,
    type: String,
    example: "anthropic:claude-opus-5-6",
    description: "The binding a reply ran on; null for a member's message.",
  })
  model!: string | null

  @ApiProperty({
    nullable: true,
    type: String,
    description: "Why a reply failed, in words to show; null otherwise.",
  })
  failure!: string | null

  @ApiProperty({ nullable: true, type: Number, example: 812 })
  input_tokens!: number | null

  @ApiProperty({ nullable: true, type: Number, example: 96 })
  output_tokens!: number | null

  @ApiProperty({
    nullable: true,
    type: String,
    example: "msg_01j9xk3m4np6q7r8s9t0v1w2x2",
    description: "The message a reply answers; null for a member's message.",
  })
  reply_to!: string | null

  @ApiProperty({
    nullable: true,
    type: String,
    example: "usr_01j9xk3m4np6q7r8s9t0v1w2x3",
    description:
      "Who sent it — for a reply, the member it answers. Null once that account is gone.",
  })
  created_by!: string | null

  @ApiProperty({ format: "date-time" })
  created_at!: string

  @ApiProperty({ nullable: true, type: String, format: "date-time" })
  completed_at!: string | null
}

/** `POST /conversations/:conversationId/messages`: `sentMessageSchema`. */
export class SentMessageDto {
  @ApiProperty({ type: MessageDto, description: "The message as stored." })
  message!: MessageDto

  @ApiProperty({
    type: MessageDto,
    description: "Its reply, `queued`: open its stream to read it.",
  })
  reply!: MessageDto
}

export function toMessageDto(message: Message): MessageDto {
  return {
    id: wireId(ID_PREFIXES.message, message.id),
    workspace_id: wireId(ID_PREFIXES.workspace, message.workspaceId),
    conversation_id: wireId(ID_PREFIXES.conversation, message.conversationId),
    role: message.role,
    state: message.state,
    parts: message.parts,
    model: message.model,
    failure: message.failure,
    input_tokens: message.inputTokens,
    output_tokens: message.outputTokens,
    reply_to: wireIdOrNull(ID_PREFIXES.message, message.replyTo),
    created_by: wireIdOrNull(ID_PREFIXES.user, message.createdBy),
    created_at: message.createdAt.toISOString(),
    completed_at: message.completedAt?.toISOString() ?? null,
  }
}

export function toSentMessageDto(sent: SentMessage): SentMessageDto {
  return {
    message: toMessageDto(sent.message),
    reply: toMessageDto(sent.reply),
  }
}
