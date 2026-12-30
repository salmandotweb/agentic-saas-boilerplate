import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Query,
  Res,
  UseInterceptors,
} from "@nestjs/common"
import {
  ApiCookieAuth,
  ApiNoContentResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from "@nestjs/swagger"
import { type PageQueryParsed, pageQuerySchema } from "@acme/shared/schemas"
import { ID_PREFIXES } from "@acme/shared/types/ids"
import type { Response } from "express"

import { CurrentUser, type UserActor } from "../../common/auth/actor.js"
import { Auth } from "../../common/auth/auth.decorator.js"
import {
  ApiPageQuery,
  ApiPageResponse,
  type CursorPage,
  cursorPage,
} from "../../common/http/response-envelope.js"
import { ParseIdPipe } from "../../common/pipes/parse-id.pipe.js"
import { ZodQueryPipe } from "../../common/pipes/zod-body.pipe.js"
import { ApiProblems } from "../../common/problems/problem-details.dto.js"
import { RouteClass } from "../../common/route-class.decorator.js"
import { TenantTransactionInterceptor } from "../../common/tenant/tenant-transaction.interceptor.js"
import { AuthService } from "./auth.service.js"
import { AccountSessionDto, toAccountSessionDto } from "./dto/auth.dto.js"

const SESSION_PARAM = {
  name: "sessionId",
  example: "sess_01j9xk3m4np6q7r8s9t0v1w2x3",
}

/**
 * The account's sessions (scope 01; architecture 02 § Sessions): every
 * browser signed in to it, one of them ended, or all of them at once. A
 * session belongs to its User, not to a Workspace, so these routes carry no
 * scoping id and the guard opens no scope; each one reads and ends only the
 * caller's own. Signing in and out are session records, never audit
 * events (architecture 02).
 */
@ApiTags("auth")
@ApiCookieAuth()
@Auth("session")
@UseInterceptors(TenantTransactionInterceptor)
@Controller("auth/sessions")
export class SessionsController {
  constructor(private readonly auth: AuthService) {}

  @Get()
  @RouteClass("list")
  @ApiPageQuery()
  @ApiOperation({
    operationId: "auth_sessions_list",
    summary: "The account's live sessions",
    description:
      "Every unrevoked, unexpired session, newest first, keyset paged; `current` marks the one this request came with.",
  })
  @ApiPageResponse(AccountSessionDto)
  @ApiProblems(HttpStatus.UNAUTHORIZED, HttpStatus.UNPROCESSABLE_ENTITY)
  async list(
    @CurrentUser() actor: UserActor,
    @Query(new ZodQueryPipe(pageQuerySchema)) query: PageQueryParsed
  ): Promise<CursorPage<AccountSessionDto>> {
    const page = await this.auth.listSessions(
      actor.userId,
      actor.sessionId,
      query
    )
    return cursorPage(page, toAccountSessionDto)
  }

  @Delete(":sessionId")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiParam(SESSION_PARAM)
  @ApiOperation({
    operationId: "auth_sessions_revoke",
    summary: "End one session",
    description:
      "Signs that browser out; the account's other sessions keep working. Ending this request's own session clears its cookie too. Another account's session, or an ended one, is 404.",
  })
  @ApiNoContentResponse()
  @ApiProblems(
    HttpStatus.UNAUTHORIZED,
    HttpStatus.FORBIDDEN,
    HttpStatus.NOT_FOUND,
    HttpStatus.UNPROCESSABLE_ENTITY
  )
  async revoke(
    @CurrentUser() actor: UserActor,
    @Param("sessionId", new ParseIdPipe(ID_PREFIXES.session, "sessionId"))
    sessionId: string,
    @Res({ passthrough: true }) response: Response
  ): Promise<void> {
    const ended = await this.auth.revokeSession(
      actor.userId,
      actor.sessionId,
      sessionId
    )
    if (ended.current) {
      response.clearCookie(this.auth.cookieName, this.auth.clearedCookie())
    }
  }

  @Delete()
  @RouteClass("mutation")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: "auth_sessions_revoke_all",
    summary: "Sign out everywhere",
    description:
      "Ends every session of the account within this request, this one included, and clears its cookie.",
  })
  @ApiNoContentResponse()
  @ApiProblems(HttpStatus.UNAUTHORIZED, HttpStatus.FORBIDDEN)
  async revokeAll(
    @CurrentUser() actor: UserActor,
    @Res({ passthrough: true }) response: Response
  ): Promise<void> {
    await this.auth.logoutEverywhere(actor.userId)
    response.clearCookie(this.auth.cookieName, this.auth.clearedCookie())
  }
}
