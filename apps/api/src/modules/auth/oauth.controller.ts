import {
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  Query,
  Req,
  Res,
  UseInterceptors,
} from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { ApiOperation, ApiTags } from "@nestjs/swagger"
import {
  OAUTH_PROVIDER,
  type OAuthProvider,
} from "@acme/shared/constants/enums"
import { oauthCallbackSchema, oauthStartSchema } from "@acme/shared/schemas"
import type { Request, Response } from "express"
import type { z } from "zod"
import { Auth } from "../../common/auth/auth.decorator.js"
import { envelope } from "../../common/http/response-envelope.js"
import { ZodQueryPipe } from "../../common/pipes/zod-body.pipe.js"
import { Problems } from "../../common/problems/problem.exception.js"
import { RouteClass } from "../../common/route-class.decorator.js"
import { TenantTransactionInterceptor } from "../../common/tenant/tenant-transaction.interceptor.js"
import type { Env } from "../../config/env.js"
import { authConfig } from "./auth.config.js"
import { AuthService } from "./auth.service.js"
import { OAuthService } from "./oauth.service.js"
import { oauthCallbackParameters } from "./core/oauth.js"

const PROVIDERS = Object.fromEntries(
  OAUTH_PROVIDER.map((provider) => [provider, provider])
)

@ApiTags("auth")
@Auth("public")
@UseInterceptors(TenantTransactionInterceptor)
@Controller("auth/oauth")
export class OAuthController {
  constructor(
    private readonly oauth: OAuthService,
    private readonly auth: AuthService,
    private readonly config: ConfigService<Env, true>
  ) {}

  @Get("providers")
  @RouteClass("public")
  @ApiOperation({
    operationId: "auth_oauth_providers",
    summary: "Available sign-in providers",
  })
  providers() {
    return envelope(this.oauth.providers())
  }

  @Get(":provider")
  @RouteClass("public")
  @ApiOperation({
    operationId: "auth_oauth_start",
    summary: "Begin OAuth sign-in or link an account",
  })
  async start(
    @Param("provider", new ParseEnumPipe(PROVIDERS)) provider: OAuthProvider,
    @Query(new ZodQueryPipe(oauthStartSchema))
    query: z.infer<typeof oauthStartSchema>,
    @Req() request: Request,
    @Res() response: Response
  ) {
    let linkUserId: string | null = null
    if (query.intent === "link") {
      const secret: unknown = request.cookies?.[authConfig.cookieName]
      const session =
        typeof secret === "string" ? await this.auth.authenticate(secret) : null
      if (!session)
        throw Problems.unauthenticated("Sign in before linking an account.")
      linkUserId = session.user.id
    }
    const start = await this.oauth.start(provider, linkUserId, query.next)
    response.cookie(
      this.oauth.cookieName(provider),
      start.verifier,
      this.auth.sessionCookie(start.expiresAt)
    )
    response.setHeader("Cache-Control", "no-store")
    response.redirect(start.url)
  }

  @Get(":provider/callback")
  @RouteClass("public")
  @ApiOperation({
    operationId: "auth_oauth_callback",
    summary: "Complete a single-use OAuth sign-in",
  })
  async callback(
    @Param("provider", new ParseEnumPipe(PROVIDERS)) provider: OAuthProvider,
    @Query() query: unknown,
    @Req() request: Request,
    @Res() response: Response
  ) {
    const app = this.config.get("APP_URL", { infer: true })
    response.clearCookie(
      this.oauth.cookieName(provider),
      this.auth.clearedCookie()
    )
    response.setHeader("Cache-Control", "no-store")
    try {
      const result = await this.oauth.complete(
        provider,
        new ZodQueryPipe(oauthCallbackSchema).transform(
          oauthCallbackParameters(query)
        ),
        request.cookies?.[this.oauth.cookieName(provider)],
        request.cookies?.[authConfig.cookieName],
        { ip: request.ip ?? null, userAgent: request.get("user-agent") ?? null }
      )
      response.cookie(
        this.auth.cookieName,
        result.issued.secret,
        this.auth.sessionCookie(result.issued.expiresAt)
      )
      response.redirect(new URL(result.next, app).toString())
    } catch {
      const secret: unknown = request.cookies?.[authConfig.cookieName]
      const session =
        typeof secret === "string" ? await this.auth.authenticate(secret) : null
      response.redirect(
        new URL(
          session ? "/account/security?oauth=failed" : "/sign-in?oauth=failed",
          app
        ).toString()
      )
    }
  }
}
