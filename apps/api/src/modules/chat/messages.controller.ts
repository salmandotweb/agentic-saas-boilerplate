import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseInterceptors,
} from "@nestjs/common"
import {
  ApiCookieAuth,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiQuery,
  ApiTags,
} from "@nestjs/swagger"
import {
  type ListMessagesQuery,
  listMessagesQuerySchema,
  type SendMessage,
  sendMessageSchema,
  type StreamMessageQuery,
  streamMessageQuerySchema,
} from "@acme/shared/schemas"
import { ID_PREFIXES } from "@acme/shared/types/ids"
import type { Request, Response } from "express"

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
import { TenantStream } from "../../common/tenant/tenant-stream.decorator.js"
import { TenantTransactionInterceptor } from "../../common/tenant/tenant-transaction.interceptor.js"
import type { WorkspaceContext } from "../../common/tenant/workspace-context.js"
import {
  MessageDto,
  SentMessageDto,
  toMessageDto,
  toSentMessageDto,
} from "./dto/message.dto.js"
import { MessagesService } from "./messages.service.js"
import { ReplyStreamService } from "./reply-stream.service.js"

const CONVERSATION_PARAM = {
  name: "conversationId",
  example: "conv_01j9xk3m4np6q7r8s9t0v1w2x3",
}
const MESSAGE_PARAM = {
  name: "messageId",
  example: "msg_01j9xk3m4np6q7r8s9t0v1w2x3",
}

const conversationId = () =>
  new ParseIdPipe(ID_PREFIXES.conversation, "conversationId")
const messageId = () => new ParseIdPipe(ID_PREFIXES.message, "messageId")

/**
 * Chat messages (scope 11, ADR-014): a conversation's transcript and the
 * send, each scoped by the conversation's id; one message, its stream, its
 * stop and its retry, addressed by the message's id alone (ADR-006) — the
 * guard reads the Workspace from either. Every route takes a browser
 * session; a `viewer` reads, a `member` sends, stops and tries again.
 *
 * A send answers at once with the message and its `queued` reply: the model
 * is called in the worker (ADR-010), and the reply is read as it is written
 * from `GET /messages/:messageId/stream`.
 */
@ApiTags("chat")
@ApiCookieAuth()
@ApiProblems(HttpStatus.UNAUTHORIZED, HttpStatus.NOT_FOUND)
@UseInterceptors(TenantTransactionInterceptor)
@Controller()
export class MessagesController {
  constructor(
    private readonly messages: MessagesService,
    private readonly streams: ReplyStreamService
  ) {}

  @Get("conversations/:conversationId/messages")
  @RouteClass("list")
  @Auth("session")
  @ApiParam(CONVERSATION_PARAM)
  @ApiPageQuery()
  @ApiOperation({
    operationId: "messages_list",
    summary: "Messages of a conversation",
    description:
      "Oldest first, keyset paged. A reply that was tried again is left out; its replacement is listed. A `queued` or `streaming` reply is listed with what it holds so far: read the rest from its stream.",
  })
  @ApiPageResponse(MessageDto)
  @ApiProblems(HttpStatus.UNPROCESSABLE_ENTITY)
  async list(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param("conversationId", conversationId()) conversation: string,
    @Query(new ZodQueryPipe(listMessagesQuerySchema)) query: ListMessagesQuery
  ): Promise<CursorPage<MessageDto>> {
    const page = await this.messages.list(scope, conversation, query)
    return cursorPage(page, toMessageDto)
  }

  @Post("conversations/:conversationId/messages")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.CREATED)
  @Auth("session")
  @Roles("member")
  @Idempotent()
  @ApiParam(CONVERSATION_PARAM)
  @ApiOperation({
    operationId: "messages_send",
    summary: "Send a message",
    description:
      "The body is `sendMessageSchema`. Answers 201 with the stored message and its `queued` reply; the worker writes the reply, read from its stream. 409 `invalid_state_transition` while a reply is still being written in the conversation; 409 `provider_unavailable` when this deployment has no provider for the conversation's model; past the plan's `chatMessagesPerMonth` (replies started this calendar month, UTC) it is 403 `plan_limit_reached`, whose body names the limit, the count and the upgrade path. With an `Idempotency-Key`, a retry is answered with the first 201 and its body, and sends no second message.",
  })
  @ApiZodBody(sendMessageSchema)
  @ApiEnvelopeResponse(SentMessageDto, HttpStatus.CREATED)
  @ApiProblems(
    HttpStatus.FORBIDDEN,
    HttpStatus.CONFLICT,
    HttpStatus.UNPROCESSABLE_ENTITY
  )
  async send(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param("conversationId", conversationId()) conversation: string,
    @Body(new ZodBodyPipe(sendMessageSchema)) body: SendMessage
  ): Promise<Envelope<SentMessageDto>> {
    const sent = await this.messages.send(scope, conversation, body.content)
    return envelope(toSentMessageDto(sent))
  }

  @Get("messages/:messageId")
  @RouteClass("detail")
  @Auth("session")
  @ApiParam(MESSAGE_PARAM)
  @ApiOperation({
    operationId: "messages_get",
    summary: "One message",
  })
  @ApiEnvelopeResponse(MessageDto)
  @ApiProblems(HttpStatus.UNPROCESSABLE_ENTITY)
  async get(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param("messageId", messageId()) message: string
  ): Promise<Envelope<MessageDto>> {
    return envelope(toMessageDto(await this.messages.get(scope, message)))
  }

  @Get("messages/:messageId/stream")
  @RouteClass("detail")
  @Auth("session")
  @TenantStream()
  @ApiParam(MESSAGE_PARAM)
  @ApiQuery({
    name: "after",
    required: false,
    type: Number,
    description:
      "The `id` of the last event the reader has; 0 or absent for the whole reply.",
  })
  @ApiProduces("text/event-stream")
  @ApiOperation({
    operationId: "messages_stream",
    summary: "A reply as it is written",
    description:
      "Server-sent events. `text` (`{ delta }`), `tool_call` (`{ id, name, title, input }`), `tool_result` (`{ id, state, summary }`) and `reset` (`{}`: the reply started over, clear what was shown) each carry `id: <seq>`; `done` (`{ message }`) carries the settled message, which replaces what was streamed, and ends the response. A settled message answers `done` at once. A comment line keeps an idle stream open. A response that ends without `done` is picked up again with `?after=<last id>`.",
  })
  @ApiOkResponse({
    description: "The stream (`chatStreamDataSchemas`).",
    content: { "text/event-stream": { schema: { type: "string" } } },
  })
  @ApiProblems(HttpStatus.UNPROCESSABLE_ENTITY)
  async stream(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param("messageId", messageId()) message: string,
    @Query(new ZodQueryPipe(streamMessageQuerySchema))
    query: StreamMessageQuery,
    @Req() request: Request,
    @Res() response: Response
  ): Promise<void> {
    await this.streams.pipe(scope, message, query.after ?? 0, request, response)
  }

  @Post("messages/:messageId/cancel")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.OK)
  @Auth("session")
  @Roles("member")
  @ApiParam(MESSAGE_PARAM)
  @ApiOperation({
    operationId: "messages_cancel",
    summary: "Stop a reply",
    description:
      "A `queued` reply is `cancelled` at once; a `streaming` one is returned still `streaming` and settles `cancelled` within about a second, with what was written, which its stream reports. A settled reply is returned as it is. 409 `invalid_state_transition` for a message that is not a reply.",
  })
  @ApiEnvelopeResponse(MessageDto)
  @ApiProblems(
    HttpStatus.FORBIDDEN,
    HttpStatus.CONFLICT,
    HttpStatus.UNPROCESSABLE_ENTITY
  )
  async cancel(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param("messageId", messageId()) message: string
  ): Promise<Envelope<MessageDto>> {
    return envelope(toMessageDto(await this.messages.cancel(scope, message)))
  }

  @Post("messages/:messageId/retry")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.CREATED)
  @Auth("session")
  @Roles("member")
  @Idempotent()
  @ApiParam(MESSAGE_PARAM)
  @ApiOperation({
    operationId: "messages_retry",
    summary: "Try a reply again",
    description:
      "For the conversation's last reply, once it is `failed` or `cancelled`: answers 201 with a new `queued` reply to the same message, which takes the old one's place in the transcript. 409 `invalid_state_transition` otherwise. The provider and the plan's `chatMessagesPerMonth` are checked as for a send: 409 `provider_unavailable`, 403 `plan_limit_reached`. With an `Idempotency-Key`, a retry of this request is answered with the first 201 and queues no second reply.",
  })
  @ApiEnvelopeResponse(MessageDto, HttpStatus.CREATED)
  @ApiProblems(
    HttpStatus.FORBIDDEN,
    HttpStatus.CONFLICT,
    HttpStatus.UNPROCESSABLE_ENTITY
  )
  async retry(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param("messageId", messageId()) message: string
  ): Promise<Envelope<MessageDto>> {
    return envelope(toMessageDto(await this.messages.retry(scope, message)))
  }
}
