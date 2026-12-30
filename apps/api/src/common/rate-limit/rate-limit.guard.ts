import { createHash } from "node:crypto"

import { type ExecutionContext, Inject, Injectable } from "@nestjs/common"
import { PATH_METADATA } from "@nestjs/common/constants"
import { Reflector } from "@nestjs/core"
import {
  ThrottlerGuard,
  type ThrottlerLimitDetail,
  type ThrottlerRequest,
} from "@nestjs/throttler"
import type { Request, Response } from "express"

import { authConfig } from "../../modules/auth/auth.config.js"
import { AuthService } from "../../modules/auth/auth.service.js"
import { ServiceTokensService } from "../../modules/auth/service-tokens.service.js"
import { AUTH_MODE_KEY, type AuthMode } from "../auth/auth.decorator.js"
import { Problems } from "../problems/problem.exception.js"
import { RateLimitStorageRepository } from "./rate-limit-storage.repository.js"
import { rateLimitConfig } from "./rate-limit.config.js"

/** Before AccessGuard: bounds auth work and leaves headers on its failures too. */
@Injectable()
export class RateLimitGuard extends ThrottlerGuard {
  constructor(
    @Inject(RateLimitStorageRepository) storage: RateLimitStorageRepository,
    @Inject(Reflector) reflector: Reflector,
    private readonly auth: AuthService,
    private readonly tokens: ServiceTokensService
  ) {
    super([{ name: "default", ...rateLimitConfig.session }], storage, reflector)
  }

  protected override async shouldSkip(
    context: ExecutionContext
  ): Promise<boolean> {
    return context.getType() !== "http"
  }

  protected override async handleRequest(
    props: ThrottlerRequest
  ): Promise<boolean> {
    const { context } = props
    const request = context.switchToHttp().getRequest<Request>()
    const controllerPath =
      this.reflector.get<string>(PATH_METADATA, context.getClass()) ?? ""
    const handlerPath =
      this.reflector.get<string>(PATH_METADATA, context.getHandler()) ?? ""
    const path = [controllerPath, handlerPath]
      .map((part) => part.replace(/^\/+|\/+$/g, ""))
      .filter(Boolean)
      .join("/")
    const modes =
      this.reflector.getAllAndOverride<AuthMode[]>(AUTH_MODE_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? []
    const isPublicAuth =
      (path === "auth" || path.startsWith("auth/")) &&
      !modes.includes("session")
    const secret: unknown = request.cookies?.[authConfig.cookieName]
    // A random cookie must never mint a fresh bucket. Only a verified session
    // id keys session limits; AccessGuard still owns authentication and access.
    const session =
      !isPublicAuth && typeof secret === "string"
        ? await this.auth.authenticate(secret)
        : null
    const name = isPublicAuth ? "auth" : "session"
    const policy = rateLimitConfig[name]
    const authorization = request.header("authorization")
    const bearer = authorization ? /^Bearer (\S+)$/i.exec(authorization) : null
    const token = bearer?.[1] ? await this.tokens.authenticate(bearer[1]) : null
    const tracker = token
      ? `token:${token.tokenId}`
      : session
        ? `session:${session.sessionId}`
        : `ip:${await super.getTracker(request)}`
    return super.handleRequest({
      ...props,
      ...policy,
      blockDuration: policy.ttl,
      getTracker: async () => tracker,
      // A policy spans every route it covers; switching routes never resets it.
      generateKey: () =>
        createHash("sha256")
          .update(JSON.stringify([name, tracker]))
          .digest("hex"),
    })
  }

  protected override async throwThrottlingException(
    context: ExecutionContext,
    detail: ThrottlerLimitDetail
  ): Promise<void> {
    const response = context.switchToHttp().getResponse<Response>()
    response.setHeader("X-RateLimit-Limit", detail.limit)
    response.setHeader("X-RateLimit-Remaining", 0)
    response.setHeader("X-RateLimit-Reset", detail.timeToExpire)
    throw Problems.rateLimited(detail.timeToBlockExpire)
  }
}
