import { ApiProperty } from "@nestjs/swagger"
import {
  AI_GENERATION_STATE,
  type AiGenerationState,
} from "@acme/shared/constants/enums"
import { MODEL_CHOICES } from "@acme/shared/constants/models"
import type { CreateAiGeneration } from "@acme/shared/schemas"
import { ID_PREFIXES } from "@acme/shared/types/ids"

import { wireId, wireIdOrNull } from "../../../common/http/wire-id.js"
import type {
  AiGeneration,
  CreateAiGenerationInput,
} from "../ai-generations.service.js"

/**
 * The wire shape of `/workspaces/:workspaceId/ai-generations` and
 * `/ai-generations/:generationId`, `aiGenerationSchema` in
 * `@acme/shared/schemas`. The body is `createAiGenerationSchema`, bound by
 * `ZodBodyPipe`.
 */
export class AiGenerationDto {
  @ApiProperty({ example: "gen_01j9xk3m4np6q7r8s9t0v1w2x3" })
  id!: string

  @ApiProperty({ example: "ws_01j9xk3m4np6q7r8s9t0v1w2x3" })
  workspace_id!: string

  @ApiProperty({
    nullable: true,
    type: String,
    example: "usr_01j9xk3m4np6q7r8s9t0v1w2x3",
    description: "Null once the account that asked is gone.",
  })
  created_by!: string | null

  @ApiProperty({
    example: MODEL_CHOICES[0].binding,
    description: "The `provider:model` binding it runs on.",
  })
  model!: string

  @ApiProperty({ example: "Draft a welcome email for new members." })
  prompt!: string

  @ApiProperty({
    nullable: true,
    type: String,
    description: "The model's answer; null until the generation succeeds.",
  })
  output!: string | null

  @ApiProperty({
    enum: AI_GENERATION_STATE,
    description:
      "`queued` until the worker takes it, `running` while the model answers, then `succeeded` or `failed`.",
  })
  state!: AiGenerationState

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      "Why it failed, in words the reader can act on; null otherwise.",
  })
  failure!: string | null

  @ApiProperty({
    nullable: true,
    type: Number,
    minimum: 0,
    description: "Input tokens the provider billed; null until it answered.",
  })
  input_tokens!: number | null

  @ApiProperty({
    nullable: true,
    type: Number,
    minimum: 0,
    description: "Output tokens the provider billed; null until it answered.",
  })
  output_tokens!: number | null

  @ApiProperty({ format: "date-time" })
  created_at!: string

  @ApiProperty({
    format: "date-time",
    nullable: true,
    type: String,
    description: "When it succeeded or failed; null while queued or running.",
  })
  completed_at!: string | null
}

export function toAiGenerationDto(generation: AiGeneration): AiGenerationDto {
  return {
    id: wireId(ID_PREFIXES.aiGeneration, generation.id),
    workspace_id: wireId(ID_PREFIXES.workspace, generation.workspaceId),
    created_by: wireIdOrNull(ID_PREFIXES.user, generation.createdBy),
    model: generation.model,
    prompt: generation.prompt,
    output: generation.output,
    state: generation.state,
    failure: generation.failure,
    input_tokens: generation.inputTokens,
    output_tokens: generation.outputTokens,
    created_at: generation.createdAt.toISOString(),
    completed_at: generation.completedAt?.toISOString() ?? null,
  }
}

/** The `POST` body, as the service's field names. */
export function fromCreateAiGeneration(
  body: CreateAiGeneration
): CreateAiGenerationInput {
  return { prompt: body.prompt, model: body.model }
}
