import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from "@nestjs/common"
import { IDEMPOTENCY_KEY_HEADER } from "@acme/shared/constants/app"
import type { Request, Response } from "express"
import { firstValueFrom, from, type Observable } from "rxjs"

import { Problems } from "../problems/problem.exception.js"
import { workspace } from "../tenant/tenant.storage.js"

import {
  idempotencyKeyExpiry,
  idempotencyKeyFault,
  requestHash,
} from "./idempotency-key.js"
import { IdempotencyRepository } from "./idempotency.repository.js"

/**
 * `Idempotency-Key` on a `POST` (architecture 04 § Idempotency). Without
 * the header the route runs as it always does.
 * With one, in the request's own tenant transaction:
 *
 * 1. the key is held for the transaction (`IdempotencyRepository.hold`); a
 *    request with the same key still running makes this one
 *    `409 conflict` with `Retry-After: 1`;
 * 2. a live stored answer for the key is compared by `requestHash` — the
 *    caller, the method, the path and the body. Equal, its body is sent again
 *    under its status and the handler never runs, so nothing is written twice
 *    and no mail is queued twice; different, `409 idempotency_mismatch`;
 * 3. with none, the handler runs, and its status and body are stored in the
 *    same transaction before it commits.
 *
 * The replayed status is the route's own: Nest sets a route's `@HttpCode()`
 * on the response before the interceptors run and again when it replies,
 * after them, so no interceptor can set another. A stored status is checked
 * against it instead, and one the route no longer answers with — a deploy
 * that changed it inside the key's lifetime — is `409 idempotency_mismatch`
 * too, never the old body under the new status.
 *
 * Only an answer that commits is stored: a refusal or any other throw rolls
 * the row back with everything else, so the retry runs again — a seat freed
 * in between lets it through. Keys are the Workspace's and live
 * `idempotencyKeyTtlHours`.
 *
 * Applied per route with `@Idempotent()`, inside the controller's
 * `TenantTransactionInterceptor` — it reads `workspace()` and the scope's
 * transaction, and `TenantRouteCheck` fails the boot on an `@Idempotent()`
 * route that is not a `POST`, that the guard scopes to no Workspace, or that
 * runs it outside that interceptor.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly keys: IdempotencyRepository) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== "http") return next.handle()
    const http = context.switchToHttp()
    const request = http.getRequest<Request>()
    const key = request.get(IDEMPOTENCY_KEY_HEADER)
    if (key === undefined) return next.handle()
    return from(this.once(request, http.getResponse<Response>(), key, next))
  }

  private async once(
    request: Request,
    response: Response,
    key: string,
    next: CallHandler
  ): Promise<unknown> {
    const fault = idempotencyKeyFault(key)
    if (fault) {
      throw Problems.validation(
        [
          {
            path: IDEMPOTENCY_KEY_HEADER,
            message: fault,
            code: "invalid_format",
          },
        ],
        "The Idempotency-Key header is not valid."
      )
    }
    const { workspaceId, actor } = workspace()
    const hash = requestHash({
      actor:
        actor.kind === "user"
          ? `user:${actor.userId}`
          : `token:${actor.tokenId}`,
      method: request.method,
      path: request.originalUrl,
      body: request.body as unknown,
    })

    if (!(await this.keys.hold(workspaceId, key))) {
      throw Problems.idempotencyInFlight()
    }
    const now = new Date()
    const stored = await this.keys.findLive(workspaceId, key, now)
    if (stored) {
      if (stored.requestHash !== hash) throw Problems.idempotencyMismatch()
      // `response.statusCode` is the route's status, which Nest replies with.
      if (stored.responseStatus !== response.statusCode) {
        throw Problems.idempotencyMismatch(
          "This Idempotency-Key was answered by an earlier version of this route, so its answer cannot be replayed. Send a new key for a new action."
        )
      }
      return stored.responseBody ?? undefined
    }

    const body: unknown = await firstValueFrom(next.handle(), {
      defaultValue: undefined,
    })
    await this.keys.store(
      {
        workspaceId,
        key,
        requestHash: hash,
        // Nest sets the route's status before any interceptor runs, and a
        // handler that answers cannot change it.
        responseStatus: response.statusCode,
        responseBody: body ?? null,
        expiresAt: idempotencyKeyExpiry(now),
      },
      now
    )
    return body
  }
}
