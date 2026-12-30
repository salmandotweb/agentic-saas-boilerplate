import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseInterceptors,
} from "@nestjs/common"
import { ApiCookieAuth, ApiOperation, ApiParam, ApiTags } from "@nestjs/swagger"
import {
  type CreateAiGeneration,
  createAiGenerationSchema,
  type ListAiGenerationsQuery,
  listAiGenerationsQuerySchema,
} from "@acme/shared/schemas"
import { ID_PREFIXES } from "@acme/shared/types/ids"

import { Auth } from "../../common/auth/auth.decorator.js"
import { CurrentWorkspace } from "../../common/auth/current-workspace.decorator.js"
import { Roles } from "../../common/auth/roles.decorator.js"
import {
  ApiEnvelopeResponse,
  ApiPageQuery,
  ApiPageResponse,
  type CursorPage,
  cursorPage,
  type Envelope,
  envelope,
} from "../../common/http/response-envelope.js"
import { Idempotent } from "../../common/idempotency/idempotent.decorator.js"
import { ParseIdPipe } from "../../common/pipes/parse-id.pipe.js"
import {
  ApiZodBody,
  ZodBodyPipe,
  ZodQueryPipe,
} from "../../common/pipes/zod-body.pipe.js"
import { ApiProblems } from "../../common/problems/problem-details.dto.js"
import { RouteClass } from "../../common/route-class.decorator.js"
import { TenantTransactionInterceptor } from "../../common/tenant/tenant-transaction.interceptor.js"
import type { WorkspaceContext } from "../../common/tenant/workspace-context.js"
import { AiGenerationsService } from "./ai-generations.service.js"
import {
  AiGenerationDto,
  fromCreateAiGeneration,
  toAiGenerationDto,
} from "./dto/ai-generation.dto.js"

const WORKSPACE_PARAM = {
  name: "workspaceId",
  example: "ws_01j9xk3m4np6q7r8s9t0v1w2x3",
}
const GENERATION_PARAM = {
  name: "generationId",
  example: "gen_01j9xk3m4np6q7r8s9t0v1w2x3",
}

/**
 * AI generations (scope 07): the collection scoped by its Workspace, one
 * generation addressed by its id alone (ADR-006), the guard reading its
 * Workspace from the id. Every Member reads them; `member` and up ask for
 * one. A create answers at once with the `queued` generation: the provider
 * call happens in the worker (ADR-010), and the client reads the generation
 * again until it settles.
 */
@ApiTags("ai")
@ApiCookieAuth()
@ApiProblems(HttpStatus.UNAUTHORIZED, HttpStatus.NOT_FOUND)
@UseInterceptors(TenantTransactionInterceptor)
@Controller()
export class AiGenerationsController {
  constructor(private readonly generations: AiGenerationsService) {}

  @Get("workspaces/:workspaceId/ai-generations")
  @RouteClass("list")
  @Auth("session")
  @ApiParam(WORKSPACE_PARAM)
  @ApiPageQuery()
  @ApiOperation({
    operationId: "ai_generations_list",
    summary: "AI generations of a workspace",
    description:
      "Newest first, keyset paged. Queued and running generations are listed beside settled ones; read them again until they settle.",
  })
  @ApiPageResponse(AiGenerationDto)
  @ApiProblems(HttpStatus.UNPROCESSABLE_ENTITY)
  async list(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Query(new ZodQueryPipe(listAiGenerationsQuerySchema))
    query: ListAiGenerationsQuery
  ): Promise<CursorPage<AiGenerationDto>> {
    const page = await this.generations.list(scope, query)
    return cursorPage(page, toAiGenerationDto)
  }

  @Post("workspaces/:workspaceId/ai-generations")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.CREATED)
  @Auth("session")
  @Roles("member")
  @Idempotent()
  @ApiParam(WORKSPACE_PARAM)
  @ApiOperation({
    operationId: "ai_generations_create",
    summary: "Ask a model for a generation",
    description:
      "The body is `createAiGenerationSchema`: a prompt, and a model from `MODEL_CHOICES` (the default when absent). Answers 201 with the `queued` generation; the worker runs it. 409 `provider_unavailable` when this deployment has no provider for the model; past the plan's `generationsPerMonth` (generations started this calendar month, UTC) it is 403 `plan_limit_reached`, whose body names the limit, the count and the upgrade path. With an `Idempotency-Key`, a retry is answered with the first 201 and its body, and queues no second generation.",
  })
  @ApiZodBody(createAiGenerationSchema)
  @ApiEnvelopeResponse(AiGenerationDto, HttpStatus.CREATED)
  @ApiProblems(
    HttpStatus.FORBIDDEN,
    HttpStatus.CONFLICT,
    HttpStatus.UNPROCESSABLE_ENTITY
  )
  async create(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Body(new ZodBodyPipe(createAiGenerationSchema)) body: CreateAiGeneration
  ): Promise<Envelope<AiGenerationDto>> {
    const generation = await this.generations.create(
      scope,
      fromCreateAiGeneration(body)
    )
    return envelope(toAiGenerationDto(generation))
  }

  @Get("ai-generations/:generationId")
  @RouteClass("detail")
  @Auth("session")
  @ApiParam(GENERATION_PARAM)
  @ApiOperation({
    operationId: "ai_generations_get",
    summary: "One AI generation",
    description:
      "Its state, and once it settles its output and token counts, or the reason it failed.",
  })
  @ApiEnvelopeResponse(AiGenerationDto)
  @ApiProblems(HttpStatus.UNPROCESSABLE_ENTITY)
  async get(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param(
      "generationId",
      new ParseIdPipe(ID_PREFIXES.aiGeneration, "generationId")
    )
    generationId: string
  ): Promise<Envelope<AiGenerationDto>> {
    const generation = await this.generations.get(scope, generationId)
    return envelope(toAiGenerationDto(generation))
  }
}
