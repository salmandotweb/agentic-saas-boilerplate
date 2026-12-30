import { createParamDecorator, type ExecutionContext } from "@nestjs/common"
import type { Request } from "express"
import type { ServiceTokenScope } from "@acme/shared/schemas"

import { Problems } from "../problems/problem.exception.js"

/**
 * Who is acting, resolved from the credential by `AccessGuard` — never from
 * the request body. Everything the audit log records is attributed to this.
 *
 * A person signs in with a browser session; a machine presents a Workspace
 * service token. The places that must name a person — anything that manages
 * people, billing or tokens — take a `UserActor` from `@CurrentUser()`, so a
 * token can never reach them.
 */
export type Actor = UserActor | ServiceTokenActor

/** A Workspace service token (`Authorization: Bearer acme_tok_…`). */
export interface ServiceTokenActor {
  kind: "service_token"
  tokenId: string
  workspaceId: string
  scopes: ServiceTokenScope[]
}

/** A browser session (the `acme_session` cookie). */
export interface UserActor {
  kind: "user"
  userId: string
  sessionId: string
}

const ACTOR_KEY = Symbol("actor")

type RequestWithActor = Request & { [ACTOR_KEY]?: Actor }

export function setActor(request: Request, actor: Actor): void {
  ;(request as RequestWithActor)[ACTOR_KEY] = actor
}

export function getActor(request: Request): Actor | undefined {
  return (request as RequestWithActor)[ACTOR_KEY]
}

/**
 * The resolved credential. Throws when the route is `public` and the caller
 * presented none — ask for `@CurrentActor()` only where a caller is required.
 */
export const CurrentActor = createParamDecorator(
  (_data: unknown, context: ExecutionContext): Actor => {
    const actor = getActor(context.switchToHttp().getRequest<Request>())
    if (!actor) throw Problems.unauthenticated("Sign in to continue.")
    return actor
  }
)

/**
 * The signed-in user: `401` for a service token as for no credential. Reach
 * for it on anything that must be a person.
 */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): UserActor => {
    const actor = getActor(context.switchToHttp().getRequest<Request>())
    if (!actor || actor.kind !== "user") {
      throw Problems.unauthenticated("Sign in to continue.")
    }
    return actor
  }
)

/** The audit log's actor columns for whoever is acting. */
export function auditActorOf(actor: Actor): {
  actorType: "user" | "service_token"
  actorId: string
} {
  return actor.kind === "user"
    ? { actorType: "user", actorId: actor.userId }
    : { actorType: "service_token", actorId: actor.tokenId }
}
