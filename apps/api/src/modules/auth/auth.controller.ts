import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Patch,
  Post,
  Req,
  Res,
  UseInterceptors,
} from "@nestjs/common"
import {
  ApiAcceptedResponse,
  ApiCookieAuth,
  ApiNoContentResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger"
import {
  type ConfirmPasswordReset,
  confirmPasswordResetSchema,
  type Login,
  loginSchema,
  type Register,
  registerSchema,
  type RequestPasswordReset,
  requestPasswordResetSchema,
  type UpdateUser,
  type UpdateUserPreferences,
  updateUserPreferencesSchema,
  updateUserSchema,
  type VerifyEmail,
  verifyEmailSchema,
} from "@acme/shared/schemas"
import type { Request, Response } from "express"

import { Auth } from "../../common/auth/auth.decorator.js"
import { CurrentUser, type UserActor } from "../../common/auth/actor.js"
import {
  ApiEnvelopeResponse,
  type Envelope,
  envelope,
} from "../../common/http/response-envelope.js"
import { ApiZodBody, ZodBodyPipe } from "../../common/pipes/zod-body.pipe.js"
import { ApiProblems } from "../../common/problems/problem-details.dto.js"
import { Problems } from "../../common/problems/problem.exception.js"
import { RouteClass } from "../../common/route-class.decorator.js"
import { TenantTransactionInterceptor } from "../../common/tenant/tenant-transaction.interceptor.js"
import { AuthService } from "./auth.service.js"
import { PASSWORD_PROBLEM_MESSAGE, checkPassword } from "./core/password.js"
import {
  fromPreferencesPatch,
  fromUserPatch,
  SessionDto,
  SessionEnvelopeDto,
  toPreferencesDto,
  toSessionDto,
  toSessionEnvelopeDto,
  toUserDto,
  UserDto,
  UserPreferencesDto,
} from "./dto/auth.dto.js"

type RequestWithCookies = Request & { cookies?: Record<string, unknown> }

/**
 * Email and password sessions, verification and reset (scope 01).
 *
 * Every response that establishes or ends a session writes the cookie here
 * and nowhere else, so there is exactly one place that decides what the
 * session cookie looks like. An emailed token travels in the body,
 * never the path, because the access log keeps paths.
 */
@ApiTags("auth")
@UseInterceptors(TenantTransactionInterceptor)
@Controller("auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post("register")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.CREATED)
  @Auth("public")
  @ApiOperation({
    operationId: "auth_register",
    summary: "Create an account and sign in",
    description:
      "Creates the account and its home in one transaction: `<first name>'s workspace`, with the caller as its owner. Issues a session cookie, returns the session, and queues one verify-email after the commit.",
  })
  @ApiZodBody(registerSchema)
  @ApiEnvelopeResponse(SessionDto, HttpStatus.CREATED)
  @ApiProblems(HttpStatus.CONFLICT, HttpStatus.UNPROCESSABLE_ENTITY)
  async register(
    @Body(new ZodBodyPipe(registerSchema)) body: Register,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ): Promise<Envelope<SessionDto>> {
    // Named on its field, as `/auth/reset/confirm` names it, so the sign-up
    // form can put the sentence under the password rather than above it.
    const problem = checkPassword(body.password, body.email)
    if (problem) {
      const message = PASSWORD_PROBLEM_MESSAGE[problem]
      throw Problems.validation(
        [{ path: "password", message, code: problem }],
        message
      )
    }

    const issued = await this.auth.register(body, clientMeta(request))
    this.setSessionCookie(response, issued.secret, issued.expiresAt)
    return envelope(toSessionDto(issued))
  }

  @Post("login")
  @RouteClass("public")
  @HttpCode(HttpStatus.OK)
  @Auth("public")
  @ApiOperation({
    operationId: "auth_login",
    summary: "Sign in with email and password",
    description:
      "A missing account and a wrong password return the same 401, on purpose. Past `loginAttempts` failures for the address in its window, 429 `rate_limited` with `Retry-After`, whatever the password and whether or not an account uses the address.",
  })
  @ApiZodBody(loginSchema)
  @ApiEnvelopeResponse(SessionDto)
  @ApiProblems(
    HttpStatus.UNAUTHORIZED,
    HttpStatus.UNPROCESSABLE_ENTITY,
    HttpStatus.TOO_MANY_REQUESTS
  )
  async login(
    @Body(new ZodBodyPipe(loginSchema)) body: Login,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ): Promise<Envelope<SessionDto>> {
    const issued = await this.auth.login(body, clientMeta(request))
    this.setSessionCookie(response, issued.secret, issued.expiresAt)
    return envelope(toSessionDto(issued))
  }

  @Post("logout")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.NO_CONTENT)
  @Auth("session")
  @ApiCookieAuth()
  @ApiOperation({
    operationId: "auth_logout",
    summary: "Sign out of this browser",
    description: "Revokes the session behind the cookie and clears it.",
  })
  @ApiNoContentResponse()
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ): Promise<void> {
    const secret = this.readCookie(request)
    if (secret) await this.auth.logout(secret)
    response.clearCookie(this.auth.cookieName, this.auth.clearedCookie())
  }

  @Post("verify")
  @RouteClass("public")
  @HttpCode(HttpStatus.NO_CONTENT)
  @Auth("public")
  @ApiOperation({
    operationId: "auth_verify",
    summary: "Confirm the email address with the emailed token",
    description:
      "Sets `email_verified_at` and spends the token. The token that verifies the address first also queues one `welcome`; a later one keeps the first verification time and queues nothing. An unknown, used or expired token is 404.",
  })
  @ApiNoContentResponse()
  @ApiZodBody(verifyEmailSchema)
  @ApiProblems(HttpStatus.NOT_FOUND, HttpStatus.UNPROCESSABLE_ENTITY)
  async verify(
    @Body(new ZodBodyPipe(verifyEmailSchema)) body: VerifyEmail
  ): Promise<void> {
    await this.auth.verifyEmail(body.token)
  }

  @Post("verify/resend")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.ACCEPTED)
  @Auth("session")
  @ApiCookieAuth()
  @ApiOperation({
    operationId: "auth_verify_resend",
    summary: "Send a fresh verification link",
    description:
      "Issues a new token and queues one `verify-email`. An account that is already verified gets the same 202 and no mail.",
  })
  @ApiAcceptedResponse()
  @ApiProblems(HttpStatus.UNAUTHORIZED, HttpStatus.FORBIDDEN)
  async resendVerification(@CurrentUser() actor: UserActor): Promise<void> {
    await this.auth.resendVerification(actor.userId)
  }

  @Post("reset")
  @RouteClass("public")
  @HttpCode(HttpStatus.ACCEPTED)
  @Auth("public")
  @ApiOperation({
    operationId: "auth_reset",
    summary: "Email a password reset link",
    description:
      "Always 202, for an address with no account too, so the route cannot be used to learn who has one.",
  })
  @ApiAcceptedResponse()
  @ApiZodBody(requestPasswordResetSchema)
  @ApiProblems(HttpStatus.UNPROCESSABLE_ENTITY)
  async requestReset(
    @Body(new ZodBodyPipe(requestPasswordResetSchema))
    body: RequestPasswordReset
  ): Promise<void> {
    await this.auth.requestPasswordReset(body.email)
  }

  @Post("reset/confirm")
  @RouteClass("public")
  @HttpCode(HttpStatus.OK)
  @Auth("public")
  @ApiOperation({
    operationId: "auth_reset_confirm",
    summary: "Set a new password with the emailed token",
    description:
      "Sets the password, spends the token, revokes every session the account held and signs this browser in. An unknown, used or expired token is 404.",
  })
  @ApiZodBody(confirmPasswordResetSchema)
  @ApiEnvelopeResponse(SessionDto)
  @ApiProblems(HttpStatus.NOT_FOUND, HttpStatus.UNPROCESSABLE_ENTITY)
  async confirmReset(
    @Body(new ZodBodyPipe(confirmPasswordResetSchema))
    body: ConfirmPasswordReset,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ): Promise<Envelope<SessionDto>> {
    const issued = await this.auth.confirmPasswordReset(
      body,
      clientMeta(request)
    )
    this.setSessionCookie(response, issued.secret, issued.expiresAt)
    return envelope(toSessionDto(issued))
  }

  @Get("me")
  @RouteClass("detail")
  @Auth("session")
  @ApiCookieAuth()
  @ApiOperation({
    operationId: "auth_me",
    summary: "The session envelope",
    description:
      "The signed-in user, their preferences, and every Workspace they belong to with their role, the plan, and what the plan allows.",
  })
  @ApiEnvelopeResponse(SessionEnvelopeDto)
  @ApiProblems(HttpStatus.UNAUTHORIZED)
  async me(
    @CurrentUser() actor: UserActor
  ): Promise<Envelope<SessionEnvelopeDto>> {
    const session = await this.auth.session(actor.userId)
    if (!session) throw new NotFoundException("Account not found.")
    return envelope(toSessionEnvelopeDto(session))
  }

  @Patch("me")
  @RouteClass("mutation")
  @Auth("session")
  @ApiCookieAuth()
  @ApiOperation({
    operationId: "auth_me_update",
    summary: "Update the signed-in account",
    description:
      "Any of `name` and `avatar_url` (an https image address, or null), and a new `password` with the right `current_password` — a wrong one is 422 on `current_password` and counts as a failed sign-in for the address, so past `loginAttempts` failures a patch carrying `password` is 429 `rate_limited` with `Retry-After`, whatever `current_password`. A password change ends every other session. Time zone and theme are `PATCH /auth/me/preferences`.",
  })
  @ApiZodBody(updateUserSchema)
  @ApiEnvelopeResponse(UserDto)
  @ApiProblems(
    HttpStatus.UNAUTHORIZED,
    HttpStatus.FORBIDDEN,
    HttpStatus.UNPROCESSABLE_ENTITY,
    HttpStatus.TOO_MANY_REQUESTS
  )
  async updateMe(
    @CurrentUser() actor: UserActor,
    @Body(new ZodBodyPipe(updateUserSchema)) body: UpdateUser
  ): Promise<Envelope<UserDto>> {
    const user = await this.auth.updateAccount(
      actor.userId,
      actor.sessionId,
      fromUserPatch(body)
    )
    return envelope(toUserDto(user))
  }

  @Delete("me")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.NO_CONTENT)
  @Auth("session")
  @ApiCookieAuth()
  @ApiOperation({
    operationId: "auth_me_delete",
    summary: "Delete the signed-in account",
    description:
      "409 while the account owns a Workspace: transfer or delete it first. Otherwise leaves every Workspace (one `member.removed` each), ends every session, clears this cookie and scrubs the account — the address tombstoned, the avatar and password gone — keeping its name, so every audit event it wrote and every invitation it sent still names the person.",
  })
  @ApiNoContentResponse()
  @ApiProblems(
    HttpStatus.UNAUTHORIZED,
    HttpStatus.FORBIDDEN,
    HttpStatus.CONFLICT
  )
  async deleteMe(
    @CurrentUser() actor: UserActor,
    @Res({ passthrough: true }) response: Response
  ): Promise<void> {
    await this.auth.deleteAccount(actor.userId)
    response.clearCookie(this.auth.cookieName, this.auth.clearedCookie())
  }

  @Patch("me/preferences")
  @RouteClass("mutation")
  @Auth("session")
  @ApiCookieAuth()
  @ApiOperation({
    operationId: "auth_me_preferences",
    summary: "Update the signed-in user's preferences",
    description:
      "Any subset of theme, time zone, the collapsed sidebar, the last Workspace, and the onboarding dismissal. Returns all of them.",
  })
  @ApiZodBody(updateUserPreferencesSchema)
  @ApiEnvelopeResponse(UserPreferencesDto)
  @ApiProblems(
    HttpStatus.UNAUTHORIZED,
    HttpStatus.FORBIDDEN,
    HttpStatus.UNPROCESSABLE_ENTITY
  )
  async updatePreferences(
    @CurrentUser() actor: UserActor,
    @Body(new ZodBodyPipe(updateUserPreferencesSchema))
    body: UpdateUserPreferences
  ): Promise<Envelope<UserPreferencesDto>> {
    const preferences = await this.auth.updatePreferences(
      actor.userId,
      fromPreferencesPatch(body)
    )
    return envelope(toPreferencesDto(preferences))
  }

  private setSessionCookie(
    response: Response,
    secret: string,
    expiresAt: Date
  ): void {
    response.cookie(
      this.auth.cookieName,
      secret,
      this.auth.sessionCookie(expiresAt)
    )
  }

  private readCookie(request: Request): string | null {
    const cookies = (request as RequestWithCookies).cookies ?? {}
    const value = cookies[this.auth.cookieName]
    return typeof value === "string" && value.length > 0 ? value : null
  }
}

/** The longest user agent a session keeps; the list only reads a device from it. */
const USER_AGENT_MAX_LENGTH = 512

/**
 * Where a new session comes from, kept for the sessions list (scope 01): the
 * client address as `TRUSTED_PROXY_HOPS` derives it, and the user agent,
 * truncated.
 */
function clientMeta(request: Request): {
  ip: string | null
  userAgent: string | null
} {
  const userAgent = request.header("user-agent")
  return {
    ip: request.ip ?? request.socket?.remoteAddress ?? null,
    userAgent: userAgent ? userAgent.slice(0, USER_AGENT_MAX_LENGTH) : null,
  }
}
