import { z } from "zod"

import { AI_GENERATION_STATE } from "../constants/enums.js"
import { MODEL_CHOICES, type ModelChoice } from "../constants/models.js"
import { ID_PREFIXES } from "../types/ids.js"
import { idSchema, pageQuerySchema, timestampSchema } from "./common.js"

/** The longest prompt a generation takes, in characters. */
export const AI_PROMPT_MAX_LENGTH = 4_000

/**
 * One AI generation (scope 07): a prompt a Member sent to a model, run in the
 * worker (ADR-010), and what came back. The `ai_generations` table's columns,
 * with prefixed ids.
 */
export const aiGenerationSchema = z.strictObject({
  id: idSchema(ID_PREFIXES.aiGeneration),
  workspace_id: idSchema(ID_PREFIXES.workspace),
  /** Null once the account that asked is gone. */
  created_by: idSchema(ID_PREFIXES.user).nullable(),
  /** The `provider:model` binding it ran on (`models.ts`). */
  model: z.string(),
  prompt: z.string(),
  /** The model's answer; null until the generation succeeds. */
  output: z.string().nullable(),
  state: z.enum(AI_GENERATION_STATE),
  /** Why it failed, in words the reader can act on; null otherwise. */
  failure: z.string().nullable(),
  /** What the provider billed, once it answered; null before. */
  input_tokens: z.number().int().nonnegative().nullable(),
  output_tokens: z.number().int().nonnegative().nullable(),
  created_at: timestampSchema,
  /** When it succeeded or failed; null while queued or running. */
  completed_at: timestampSchema.nullable(),
})
export type AiGeneration = z.infer<typeof aiGenerationSchema>

const MODEL_BINDINGS = MODEL_CHOICES.map(
  ({ binding }) => binding
) as unknown as readonly [ModelChoice, ...ModelChoice[]]

/** A model a request may name: a binding of `MODEL_CHOICES`. */
export const modelChoiceSchema = z.enum(MODEL_BINDINGS)

/**
 * `POST /workspaces/:workspaceId/ai-generations`: the prompt, and a model
 * from `MODEL_CHOICES` — the default binding when none is named.
 */
export const createAiGenerationSchema = z.strictObject({
  prompt: z
    .string()
    .trim()
    .min(1, "Write a prompt.")
    // `ai.test.ts` holds the sentence to the constant.
    .max(AI_PROMPT_MAX_LENGTH, "Keep the prompt under 4,000 characters."),
  model: modelChoiceSchema.optional(),
})
export type CreateAiGeneration = z.infer<typeof createAiGenerationSchema>

/** `GET /workspaces/:workspaceId/ai-generations`: newest first. */
export const listAiGenerationsQuerySchema = pageQuerySchema
export type ListAiGenerationsQuery = z.infer<
  typeof listAiGenerationsQuerySchema
>
