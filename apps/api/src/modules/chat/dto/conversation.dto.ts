import { ApiProperty } from "@nestjs/swagger"
import type {
  CreateConversation,
  UpdateConversation,
} from "@acme/shared/schemas"
import { ID_PREFIXES } from "@acme/shared/types/ids"

import { wireId, wireIdOrNull } from "../../../common/http/wire-id.js"
import type {
  Conversation,
  ConversationPatchInput,
  CreateConversationInput,
} from "../conversations.service.js"

/**
 * The wire shape of `/workspaces/:workspaceId/conversations` and
 * `/conversations/:conversationId`, `conversationSchema` in
 * `@acme/shared/schemas`. Bodies are `createConversationSchema` and
 * `updateConversationSchema`, bound by `ZodBodyPipe`.
 */
export class ConversationDto {
  @ApiProperty({ example: "conv_01j9xk3m4np6q7r8s9t0v1w2x3" })
  id!: string

  @ApiProperty({ example: "ws_01j9xk3m4np6q7r8s9t0v1w2x3" })
  workspace_id!: string

  @ApiProperty({
    nullable: true,
    type: String,
    example: "Which projects are still active?",
    description:
      "Taken from the first message until someone renames it; null before either.",
  })
  title!: string | null

  @ApiProperty({
    example: "anthropic:claude-opus-5-6",
    description: "The `provider:model` binding its replies run on.",
  })
  model!: string

  @ApiProperty({
    nullable: true,
    type: String,
    example: "usr_01j9xk3m4np6q7r8s9t0v1w2x3",
    description: "Null once the account that started it is gone.",
  })
  created_by!: string | null

  @ApiProperty({ format: "date-time" })
  created_at!: string

  @ApiProperty({
    format: "date-time",
    description: "When it was last active: the list's order.",
  })
  updated_at!: string
}

export function toConversationDto(conversation: Conversation): ConversationDto {
  return {
    id: wireId(ID_PREFIXES.conversation, conversation.id),
    workspace_id: wireId(ID_PREFIXES.workspace, conversation.workspaceId),
    title: conversation.title,
    model: conversation.model,
    created_by: wireIdOrNull(ID_PREFIXES.user, conversation.createdBy),
    created_at: conversation.createdAt.toISOString(),
    updated_at: conversation.updatedAt.toISOString(),
  }
}

/** The `POST` body, as the service's field names. */
export function fromCreateConversation(
  body: CreateConversation
): CreateConversationInput {
  return { title: body.title, model: body.model }
}

/** The `PATCH` body, as the service's field names; absent stays absent. */
export function fromConversationPatch(
  body: UpdateConversation
): ConversationPatchInput {
  return { title: body.title, model: body.model }
}
