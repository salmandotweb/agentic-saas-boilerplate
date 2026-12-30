import { z } from "zod"

import { ID_PREFIXES } from "../types/ids.js"
import { modelChoiceSchema } from "./ai.js"
import { idSchema, pageQuerySchema, timestampSchema } from "./common.js"

/** The longest title a conversation takes, in characters. */
export const CONVERSATION_TITLE_MAX_LENGTH = 120

/**
 * A conversation's title: one line. A conversation with none shows the start
 * of its first message, which the API writes as the title when it arrives.
 */
export const conversationTitleSchema = z
  .string()
  .trim()
  .min(1, "Give the conversation a title.")
  // `conversation.test.ts` holds the sentence to the constant.
  .max(CONVERSATION_TITLE_MAX_LENGTH, "Keep the title under 120 characters.")

/**
 * One chat conversation (scope 11): a Workspace's, readable by every Member.
 * The `conversations` table's columns, with prefixed ids.
 */
export const conversationSchema = z.strictObject({
  id: idSchema(ID_PREFIXES.conversation),
  workspace_id: idSchema(ID_PREFIXES.workspace),
  /** Null until the first message, or a rename, gives it one. */
  title: z.string().nullable(),
  /** The `provider:model` binding its replies run on (`models.ts`). */
  model: z.string(),
  /** Null once the account that started it is gone. */
  created_by: idSchema(ID_PREFIXES.user).nullable(),
  created_at: timestampSchema,
  /** When it was last active: a message sent, a rename. */
  updated_at: timestampSchema,
})
export type Conversation = z.infer<typeof conversationSchema>

/**
 * `POST /workspaces/:workspaceId/conversations`: a title and a model from
 * `MODEL_CHOICES`, both optional — the default binding when none is named.
 */
export const createConversationSchema = z.strictObject({
  title: conversationTitleSchema.optional(),
  model: modelChoiceSchema.optional(),
})
export type CreateConversation = z.infer<typeof createConversationSchema>

/** `PATCH /conversations/:conversationId`: a merge-patch; an absent key stays. */
export const updateConversationSchema = z
  .strictObject({
    title: conversationTitleSchema,
    model: modelChoiceSchema,
  })
  .partial()
export type UpdateConversation = z.infer<typeof updateConversationSchema>

/** `GET /workspaces/:workspaceId/conversations`: the most recently active first. */
export const listConversationsQuerySchema = pageQuerySchema
export type ListConversationsQuery = z.infer<
  typeof listConversationsQuerySchema
>
