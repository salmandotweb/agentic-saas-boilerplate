import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  Optional,
} from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Reflector } from "@nestjs/core"
import { ID_PREFIXES } from "@acme/shared/types/ids"
import type { Request, Response } from "express"

import type { Env } from "../../config/env.js"
import type { MemberRole } from "../../database/schema/enums.js"
import { authConfig } from "../../modules/auth/auth.config.js"
import { AuthService } from "../../modules/auth/auth.service.js"
import { ServiceTokensService } from "../../modules/auth/service-tokens.service.js"
import type { ServiceTokenScope } from "@acme/shared/schemas"
import { atLeast, roleRefusal } from "../../modules/workspaces/core/roles.js"
import type {
  ItemKind,
  ItemScope,
} from "../../modules/workspaces/workspaces.repository.js"
import { WorkspacesService } from "../../modules/workspaces/workspaces.service.js"
import { getRequestId } from "../../telemetry/request-id.middleware.js"
import { routeParam } from "../http/route-param.js"
import { uuidOfWireId } from "../pipes/parse-id.pipe.js"
import { Problems } from "../problems/problem.exception.js"
import { setWorkspaceContext } from "../tenant/tenant.storage.js"

import { type UserActor, setActor } from "./actor.js"
import { TOKEN_SCOPE_KEY } from "./token-scope.decorator.js"
import { AUTH_MODE_KEY, type AuthMode } from "./auth.decorator.js"
import { hasAllowedOrigin, hasBrowserMarker, isSafeMethod } from "./origin.js"
import { ROLES_KEY } from "./roles.decorator.js"
import { SIGNED_WEBHOOK_KEY } from "./signed-webhook.decorator.js"

/**
 * The one guard, registered globally by `CommonModule`, doing three things in
 * order:
 *
 * 1. **Who is calling.** Resolve the session cookie into an `Actor`, and
 *    apply the CSRF pair — `Origin` and `X-Requested-With` — to every
 *    write, public routes included (architecture 02), but a provider's
 *    `@SignedWebhook()`, which no browser calls and whose handler checks the
 *    provider's signature instead. A route
 *    that acts on the session re-issues its cookie with the session's
 *    remaining lifetime, so the browser's copy slides with the server's.
 * 2. **Which Workspace.** Turn the path's `:workspaceId`, or the one item id
 *    a flat route carries (`:projectId`, …), into a
 *    `WorkspaceContext`, which `TenantTransactionInterceptor` then opens its
 *    transaction with. An unknown or foreign id is `404`, never `403`.
 * 3. **May they reach this handler.** Compare the membership's role with the
 *    `@Roles()` floor, using `atLeast` (architecture 02).
 *
 * It answers *who* and *where*, never *what*: the specific permission is
 * re-checked in the service against `workspaces/core/roles.ts`, because a
 * route decorator is a coarse instrument and the domain owns the rule.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly config: ConfigService<Env, true>,
    private readonly auth: AuthService,
    private readonly workspaces: WorkspacesService,
    @Optional() private readonly tokens?: ServiceTokensService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== "http") return true
    const request = context.switchToHttp().getRequest<Request>()
    const modes = this.modesFor(context)

    // A provider's webhook, server to server (`@SignedWebhook()`): it sends
    // no Origin and no browser marker and acts for no caller, so neither the
    // CSRF pair nor a credential applies. Its handler verifies the provider's
    // signature over the raw body before it reads anything.
    if (
      this.reflector.getAllAndOverride<boolean>(SIGNED_WEBHOOK_KEY, [
        context.getHandler(),
        context.getClass(),
      ])
    ) {
      return true
    }

    const authorization = request.header("authorization")
    if (authorization !== undefined) {
      if (!modes.includes("token"))
        throw Problems.forbidden(
          "Service tokens cannot access this action. Sign in to continue."
        )
      const match = /^Bearer (\S+)$/i.exec(authorization)
      const actor = match?.[1]
        ? await this.tokens?.authenticate(match[1])
        : null
      if (!actor)
        throw Problems.unauthenticated(
          "This service token is invalid, revoked or expired."
        )
      const needed = this.reflector.getAllAndOverride<ServiceTokenScope>(
        TOKEN_SCOPE_KEY,
        [context.getHandler(), context.getClass()]
      )
      if (!needed || !actor.scopes.includes(needed))
        throw Problems.forbidden(
          "This token does not have the required permission."
        )
      const scope = await this.resolveScope(request)
      if (!scope || scope.workspaceId !== actor.workspaceId)
        throw Problems.notFound("Resource not found.")
      setActor(request, actor)
      setWorkspaceContext(request, {
        requestId: getRequestId(request),
        actor,
        workspaceId: actor.workspaceId,
        projectId: scope.projectId ?? undefined,
        // A token acts as a `member` at most; its scopes narrow that further,
        // and nothing that manages people, billing or tokens accepts one.
        role: "member",
      })
      return true
    }

    const session = await this.authenticate(request)
    if (!session) {
      if (!modes.includes("public")) {
        throw Problems.unauthenticated("Sign in to continue.")
      }
      // A public write still has to come from our web app: a form on another
      // site must not sign a browser in, or spend someone's emailed token.
      this.assertSameSite(request)
      return true
    }
    this.assertSameSite(request)
    if (!modes.includes("session")) {
      // A credential was presented to a route that accepts none. Ignoring it
      // is right: `public` means the handler does not act on the caller.
      return true
    }
    const { actor } = session
    setActor(request, actor)
    this.slideCookie(context, session)

    await this.scopeToWorkspace(context, request, actor)
    return true
  }

  /**
   * The sliding window reaches the browser (architecture 02 § Sessions): the
   * cookie was set at sign-in with thirty days to live, and the session's
   * `expires_at` moves while it is used, so every response to a request the
   * session made carries the cookie again with what is left of it — as
   * `express-session`'s `rolling` does. A handler that ends the session
   * clears the cookie after this, and the later header wins.
   */
  private slideCookie(
    context: ExecutionContext,
    session: { secret: string; expiresAt: Date }
  ): void {
    const response = context.switchToHttp().getResponse<Response>()
    response.cookie(
      authConfig.cookieName,
      session.secret,
      this.auth.sessionCookie(session.expiresAt)
    )
  }

  /** Method metadata wins over the controller's, so a route can opt out. */
  private modesFor(context: ExecutionContext): AuthMode[] {
    const modes = this.reflector.getAllAndOverride<AuthMode[]>(AUTH_MODE_KEY, [
      context.getHandler(),
      context.getClass(),
    ])
    if (!modes?.length) {
      // `RouteAuthCheck` refuses to boot without `@Auth()`, so reaching this
      // means the metadata was lost rather than forgotten. Fail closed.
      throw Problems.forbidden("This route declares no authentication mode.")
    }
    return modes
  }

  /** An absent, expired or revoked cookie is `null`, never an exception. */
  private async authenticate(
    request: Request
  ): Promise<{ actor: UserActor; secret: string; expiresAt: Date } | null> {
    const secret = request.cookies?.[authConfig.cookieName] as
      string | undefined
    if (!secret) return null
    const session = await this.auth.authenticate(secret)
    if (!session) return null
    return {
      actor: {
        kind: "user",
        userId: session.user.id,
        sessionId: session.sessionId,
      },
      secret,
      expiresAt: session.expiresAt,
    }
  }

  /**
   * A cookie is attached by the browser whoever asked for the request, so a
   * write has to prove it came from our own web app: an `Origin` we allow,
   * and the browser marker header, which a form on another site cannot set.
   * An absent header fails either check. Public writes are held to the same
   * pair, because signing in, signing up and spending an emailed token all
   * set a cookie a cross-site form could otherwise plant.
   */
  private assertSameSite(request: Request): void {
    if (isSafeMethod(request.method)) return
    const allowed = this.config
      .get("CORS_ORIGIN", { infer: true })
      .split(",")
      .map((origin) => origin.trim())
    if (!hasAllowedOrigin(request, allowed)) {
      throw Problems.forbidden(
        "This request did not come from an allowed origin."
      )
    }
    if (!hasBrowserMarker(request)) {
      throw Problems.forbidden(
        "This request did not come from the Acme web app."
      )
    }
  }

  private async scopeToWorkspace(
    context: ExecutionContext,
    request: Request,
    actor: UserActor
  ): Promise<void> {
    const scope = await this.resolveScope(request)
    if (!scope) return

    const membership = await this.workspaces.membershipOf(
      scope.workspaceId,
      actor.userId
    )
    // Not a member, or no such workspace or item: the same answer either
    // way, because telling them apart would leak which ids exist.
    if (!membership) throw Problems.notFound(`${scope.noun} not found.`)

    // A floor, not a list: `@Roles("admin")` admits an owner. No `@Roles()`
    // is the viewer floor, because membership is the read grant.
    const floor = this.reflector.getAllAndOverride<MemberRole | undefined>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()]
    )
    if (floor && !atLeast(membership.role, floor)) {
      throw Problems.forbidden(roleRefusal(floor, membership.role))
    }

    setWorkspaceContext(request, {
      requestId: getRequestId(request),
      actor,
      workspaceId: scope.workspaceId,
      projectId: scope.projectId ?? undefined,
      role: membership.role,
    })
  }

  /**
   * The Workspace a path names (architecture 02 § Resolution, step 3):
   * `:workspaceId` as given, otherwise the route's one scoping item id, read
   * by primary key for its `workspace_id` and, where the row has one, its
   * `project_id`. A malformed id — or one of another prefix — is `422`
   * before any query runs; an unknown one is `404`, the answer a foreign one
   * gets too. A route with none of these parameters is not scoped at all.
   */
  private async resolveScope(
    request: Request
  ): Promise<(ItemScope & { noun: string }) | null> {
    const workspaceParam = routeParam(request, "workspaceId")
    if (workspaceParam !== undefined) {
      return {
        workspaceId: uuidOfWireId(
          workspaceParam,
          ID_PREFIXES.workspace,
          "workspaceId"
        ),
        projectId: null,
        noun: "Workspace",
      }
    }
    for (const [param, item] of Object.entries(SCOPING_PARAMS)) {
      const value = routeParam(request, param)
      if (value === undefined) continue
      const id = uuidOfWireId(value, item.prefix, param)
      const scope = await this.workspaces.scopeOf(item.kind, id)
      if (!scope) throw Problems.notFound(`${item.noun} not found.`)
      return { ...scope, noun: item.noun }
    }
    return null
  }
}

/**
 * The item ids a flat route may be scoped by (ADR-006): each parameter's
 * prefix, the item it names, and the noun a `404` uses. A route carries at
 * most one; the Member and invitation-admin routes carry `:workspaceId`
 * instead, their exemption from flat routes (architecture 04). Exported for
 * `test/role-floors.e2e-spec.ts`, which walks every route these scope.
 */
export const SCOPING_PARAMS: Record<
  string,
  { prefix: string; kind: ItemKind; noun: string }
> = {
  projectId: { prefix: ID_PREFIXES.project, kind: "project", noun: "Project" },
  generationId: {
    prefix: ID_PREFIXES.aiGeneration,
    kind: "ai_generation",
    noun: "Generation",
  },
  conversationId: {
    prefix: ID_PREFIXES.conversation,
    kind: "conversation",
    noun: "Conversation",
  },
  messageId: { prefix: ID_PREFIXES.message, kind: "message", noun: "Message" },
}
