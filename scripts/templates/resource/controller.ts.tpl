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
  type Create__Pascal__,
  create__Pascal__Schema,
  type List__Pascals__Query,
  list__Pascals__QuerySchema,
  type Update__Pascal__,
  update__Pascal__Schema,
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
import { __Pascals__Service } from "./__kebabs__.service.js"
import {
  __Pascal__Dto,
  fromCreate__Pascal__,
  from__Pascal__Patch,
  to__Pascal__Dto,
} from "./dto/__kebab__.dto.js"

const WORKSPACE_PARAM = {
  name: "workspaceId",
  example: "ws_01j9xk3m4np6q7r8s9t0v1w2x3",
}
const ITEM_PARAM = {
  name: "__camel__Id",
  example: "__prefix___01j9xk3m4np6q7r8s9t0v1w2x3",
}

/**
 * __Humans__: the collection scoped by its Workspace, one addressed by its
 * id alone (ADR-006), the guard reading its Workspace from the id. Every
 * route takes a browser session; a `viewer` reads and a `member` writes.
 */
@ApiTags("__kebabs__")
@ApiCookieAuth()
@ApiProblems(HttpStatus.UNAUTHORIZED, HttpStatus.NOT_FOUND)
@UseInterceptors(TenantTransactionInterceptor)
@Controller()
export class __Pascals__Controller {
  constructor(private readonly __camels__: __Pascals__Service) {}

  @Get("workspaces/:workspaceId/__kebabs__")
  @RouteClass("list")
  @Auth("session")
  @ApiParam(WORKSPACE_PARAM)
  @ApiPageQuery()
  @ApiOperation({
    operationId: "__snakes___list",
    summary: "__Humans__ of a workspace",
    description: "Newest first, keyset paged.",
  })
  @ApiPageResponse(__Pascal__Dto)
  @ApiProblems(HttpStatus.UNPROCESSABLE_ENTITY)
  async list(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Query(new ZodQueryPipe(list__Pascals__QuerySchema))
    query: List__Pascals__Query
  ): Promise<CursorPage<__Pascal__Dto>> {
    const page = await this.__camels__.list(scope, query)
    return cursorPage(page, to__Pascal__Dto)
  }

  @Post("workspaces/:workspaceId/__kebabs__")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.CREATED)
  @Auth("session")
  @Roles("member")
  @Idempotent()
  @ApiParam(WORKSPACE_PARAM)
  @ApiOperation({
    operationId: "__snakes___create",
    summary: "Create __a__ __human__",
    description:
      "The body is `create__Pascal__Schema`. With an `Idempotency-Key`, a retry is answered with the first 201 and its body, and creates no second __human__.",
  })
  @ApiZodBody(create__Pascal__Schema)
  @ApiEnvelopeResponse(__Pascal__Dto, HttpStatus.CREATED)
  @ApiProblems(
    HttpStatus.FORBIDDEN,
    HttpStatus.CONFLICT,
    HttpStatus.UNPROCESSABLE_ENTITY
  )
  async create(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Body(new ZodBodyPipe(create__Pascal__Schema)) body: Create__Pascal__
  ): Promise<Envelope<__Pascal__Dto>> {
    const created = await this.__camels__.create(
      scope,
      fromCreate__Pascal__(body)
    )
    return envelope(to__Pascal__Dto(created))
  }

  @Get("__kebabs__/:__camel__Id")
  @RouteClass("detail")
  @Auth("session")
  @ApiParam(ITEM_PARAM)
  @ApiOperation({
    operationId: "__snakes___get",
    summary: "One __human__",
  })
  @ApiEnvelopeResponse(__Pascal__Dto)
  @ApiProblems(HttpStatus.UNPROCESSABLE_ENTITY)
  async get(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param("__camel__Id", new ParseIdPipe(ID_PREFIXES.__camel__, "__camel__Id"))
    __camel__Id: string
  ): Promise<Envelope<__Pascal__Dto>> {
    const found = await this.__camels__.get(scope, __camel__Id)
    return envelope(to__Pascal__Dto(found))
  }

  @Patch("__kebabs__/:__camel__Id")
  @RouteClass("mutation")
  @Auth("session")
  @Roles("member")
  @ApiParam(ITEM_PARAM)
  @ApiOperation({
    operationId: "__snakes___update",
    summary: "Rename __a__ __human__",
    description:
      "A merge-patch (`update__Pascal__Schema`): omitted fields stay as they are.",
  })
  @ApiZodBody(update__Pascal__Schema)
  @ApiEnvelopeResponse(__Pascal__Dto)
  @ApiProblems(
    HttpStatus.FORBIDDEN,
    HttpStatus.CONFLICT,
    HttpStatus.UNPROCESSABLE_ENTITY
  )
  async update(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param("__camel__Id", new ParseIdPipe(ID_PREFIXES.__camel__, "__camel__Id"))
    __camel__Id: string,
    @Body(new ZodBodyPipe(update__Pascal__Schema)) body: Update__Pascal__
  ): Promise<Envelope<__Pascal__Dto>> {
    const updated = await this.__camels__.update(
      scope,
      __camel__Id,
      from__Pascal__Patch(body)
    )
    return envelope(to__Pascal__Dto(updated))
  }

  @Delete("__kebabs__/:__camel__Id")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.NO_CONTENT)
  @Auth("session")
  @Roles("member")
  @ApiParam(ITEM_PARAM)
  @ApiOperation({
    operationId: "__snakes___delete",
    summary: "Delete __a__ __human__",
    description:
      "The `__snake__.deleted` audit event outlives the __human__.",
  })
  @ApiNoContentResponse()
  @ApiProblems(
    HttpStatus.FORBIDDEN,
    HttpStatus.CONFLICT,
    HttpStatus.UNPROCESSABLE_ENTITY
  )
  async remove(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param("__camel__Id", new ParseIdPipe(ID_PREFIXES.__camel__, "__camel__Id"))
    __camel__Id: string
  ): Promise<void> {
    await this.__camels__.remove(scope, __camel__Id)
  }
}
