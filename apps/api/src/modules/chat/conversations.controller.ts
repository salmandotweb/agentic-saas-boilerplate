import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseInterceptors,
} from "@nestjs/common"
import {
  ApiCookieAuth,
  ApiNoContentResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from "@nestjs/swagger"
import {
  type CreateConversation,
  createConversationSchema,
  type ListConversationsQuery,
  listConversationsQuerySchema,
  type UpdateConversation,
  updateConversationSchema,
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
import { ConversationsService } from "./conversations.service.js"
import {
  ConversationDto,
  fromConversationPatch,
  fromCreateConversation,
  toConversationDto,
} from "./dto/conversation.dto.js"

const WORKSPACE_PARAM = {
  name: "workspaceId",
  example: "ws_01j9xk3m4np6q7r8s9t0v1w2x3",
}
const ITEM_PARAM = {
  name: "conversationId",
  example: "conv_01j9xk3m4np6q7r8s9t0v1w2x3",
}

/**
 * Chat conversations (scope 11): the collection scoped by its Workspace, one
 * addressed by its id alone (ADR-006), the guard reading its Workspace from
 * the id. Every route takes a browser session; a `viewer` reads and a
 * `member` starts, renames and deletes.
 */
@ApiTags("conversations")
@ApiCookieAuth()
@ApiProblems(HttpStatus.UNAUTHORIZED, HttpStatus.NOT_FOUND)
@UseInterceptors(TenantTransactionInterceptor)
@Controller()
export class ConversationsController {
  constructor(private readonly conversations: ConversationsService) {}

  @Get("workspaces/:workspaceId/conversations")
  @RouteClass("list")
  @Auth("session")
  @ApiParam(WORKSPACE_PARAM)
  @ApiPageQuery()
  @ApiOperation({
    operationId: "conversations_list",
    summary: "Conversations of a workspace",
    description: "The most recently active first, keyset paged.",
  })
  @ApiPageResponse(ConversationDto)
  @ApiProblems(HttpStatus.UNPROCESSABLE_ENTITY)
  async list(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Query(new ZodQueryPipe(listConversationsQuerySchema))
    query: ListConversationsQuery
  ): Promise<CursorPage<ConversationDto>> {
    const page = await this.conversations.list(scope, query)
    return cursorPage(page, toConversationDto)
  }

  @Post("workspaces/:workspaceId/conversations")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.CREATED)
  @Auth("session")
  @Roles("member")
  @Idempotent()
  @ApiParam(WORKSPACE_PARAM)
  @ApiOperation({
    operationId: "conversations_create",
    summary: "Start a conversation",
    description:
      "The body is `createConversationSchema`: an optional `title` and an optional `model` from the offered choices, the default when absent. With an `Idempotency-Key`, a retry is answered with the first 201 and its body, and starts no second conversation.",
  })
  @ApiZodBody(createConversationSchema)
  @ApiEnvelopeResponse(ConversationDto, HttpStatus.CREATED)
  @ApiProblems(
    HttpStatus.FORBIDDEN,
    HttpStatus.CONFLICT,
    HttpStatus.UNPROCESSABLE_ENTITY
  )
  async create(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Body(new ZodBodyPipe(createConversationSchema)) body: CreateConversation
  ): Promise<Envelope<ConversationDto>> {
    const created = await this.conversations.create(
      scope,
      fromCreateConversation(body)
    )
    return envelope(toConversationDto(created))
  }

  @Get("conversations/:conversationId")
  @RouteClass("detail")
  @Auth("session")
  @ApiParam(ITEM_PARAM)
  @ApiOperation({
    operationId: "conversations_get",
    summary: "One conversation",
  })
  @ApiEnvelopeResponse(ConversationDto)
  @ApiProblems(HttpStatus.UNPROCESSABLE_ENTITY)
  async get(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param(
      "conversationId",
      new ParseIdPipe(ID_PREFIXES.conversation, "conversationId")
    )
    conversationId: string
  ): Promise<Envelope<ConversationDto>> {
    const found = await this.conversations.get(scope, conversationId)
    return envelope(toConversationDto(found))
  }

  @Patch("conversations/:conversationId")
  @RouteClass("mutation")
  @Auth("session")
  @Roles("member")
  @ApiParam(ITEM_PARAM)
  @ApiOperation({
    operationId: "conversations_update",
    summary: "Rename a conversation or change its model",
    description:
      "A merge-patch (`updateConversationSchema`): omitted fields stay as they are. A new model applies to the replies that follow.",
  })
  @ApiZodBody(updateConversationSchema)
  @ApiEnvelopeResponse(ConversationDto)
  @ApiProblems(
    HttpStatus.FORBIDDEN,
    HttpStatus.CONFLICT,
    HttpStatus.UNPROCESSABLE_ENTITY
  )
  async update(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param(
      "conversationId",
      new ParseIdPipe(ID_PREFIXES.conversation, "conversationId")
    )
    conversationId: string,
    @Body(new ZodBodyPipe(updateConversationSchema)) body: UpdateConversation
  ): Promise<Envelope<ConversationDto>> {
    const updated = await this.conversations.update(
      scope,
      conversationId,
      fromConversationPatch(body)
    )
    return envelope(toConversationDto(updated))
  }

  @Delete("conversations/:conversationId")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.NO_CONTENT)
  @Auth("session")
  @Roles("member")
  @ApiParam(ITEM_PARAM)
  @ApiOperation({
    operationId: "conversations_delete",
    summary: "Delete a conversation",
    description:
      "Deletes the conversation and its messages' text. Refused with `409 invalid_state_transition` while a reply is being written. The month's chat allowance is not given back, and the `conversation.deleted` audit event outlives the conversation.",
  })
  @ApiNoContentResponse()
  @ApiProblems(
    HttpStatus.FORBIDDEN,
    HttpStatus.CONFLICT,
    HttpStatus.UNPROCESSABLE_ENTITY
  )
  async remove(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param(
      "conversationId",
      new ParseIdPipe(ID_PREFIXES.conversation, "conversationId")
    )
    conversationId: string
  ): Promise<void> {
    await this.conversations.remove(scope, conversationId)
  }
}
