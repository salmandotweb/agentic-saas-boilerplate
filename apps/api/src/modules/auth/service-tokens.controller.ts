import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
  UseInterceptors,
} from "@nestjs/common"
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger"
import {
  createServiceTokenSchema,
  type CreateServiceToken,
  pageQuerySchema,
  type PageQueryParsed,
} from "@acme/shared/schemas"
import { ID_PREFIXES } from "@acme/shared/types/ids"
import { CurrentUser, type UserActor } from "../../common/auth/actor.js"
import { Auth } from "../../common/auth/auth.decorator.js"
import { CurrentWorkspace } from "../../common/auth/current-workspace.decorator.js"
import { Roles } from "../../common/auth/roles.decorator.js"
import {
  envelope,
  cursorPage,
  ApiPageQuery,
} from "../../common/http/response-envelope.js"
import { ParseIdPipe } from "../../common/pipes/parse-id.pipe.js"
import {
  ApiZodBody,
  ZodBodyPipe,
  ZodQueryPipe,
} from "../../common/pipes/zod-body.pipe.js"
import { RouteClass } from "../../common/route-class.decorator.js"
import { TenantTransactionInterceptor } from "../../common/tenant/tenant-transaction.interceptor.js"
import type { WorkspaceContext } from "../../common/tenant/workspace-context.js"
import { ServiceTokensService } from "./service-tokens.service.js"

@ApiTags("auth")
@ApiCookieAuth()
@Auth("session")
@Roles("admin")
@UseInterceptors(TenantTransactionInterceptor)
@Controller("workspaces/:workspaceId/service-tokens")
export class ServiceTokensController {
  constructor(private readonly tokens: ServiceTokensService) {}
  @Get()
  @RouteClass("list")
  @ApiPageQuery()
  @ApiOperation({
    operationId: "service_tokens_list",
    summary: "Workspace service tokens",
  })
  async list(
    @CurrentWorkspace() scope: WorkspaceContext,
    @CurrentUser() actor: UserActor,
    @Query(new ZodQueryPipe(pageQuerySchema)) query: PageQueryParsed
  ) {
    return cursorPage(
      await this.tokens.list(scope.workspaceId, actor.userId, query),
      (token) => token
    )
  }
  @Post()
  @HttpCode(201)
  @Header("Cache-Control", "no-store")
  @RouteClass("mutation")
  @ApiOperation({
    operationId: "service_tokens_create",
    summary: "Create a service token; the secret is returned once",
  })
  @ApiZodBody(createServiceTokenSchema)
  async create(
    @CurrentWorkspace() scope: WorkspaceContext,
    @CurrentUser() actor: UserActor,
    @Body(new ZodBodyPipe(createServiceTokenSchema)) input: CreateServiceToken
  ) {
    return envelope(
      await this.tokens.create(scope.workspaceId, actor.userId, input)
    )
  }
  @Delete(":tokenId")
  @HttpCode(204)
  @RouteClass("mutation")
  @ApiOperation({
    operationId: "service_tokens_revoke",
    summary: "Revoke a service token immediately",
  })
  async revoke(
    @CurrentWorkspace() scope: WorkspaceContext,
    @CurrentUser() actor: UserActor,
    @Param("tokenId", new ParseIdPipe(ID_PREFIXES.serviceToken, "tokenId"))
    tokenId: string
  ) {
    await this.tokens.revoke(scope.workspaceId, actor.userId, tokenId)
  }
}
