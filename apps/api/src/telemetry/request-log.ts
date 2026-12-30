import type { Request, Response } from "express"
import type { Level } from "pino"
import type { Options } from "pino-http"

import { getActor } from "../common/auth/actor.js"
import type { ProblemCode } from "../common/problems/problem-codes.js"
import { getWorkspaceContext } from "../common/tenant/tenant.storage.js"

import { lineOptions } from "./line-options.js"
import { logContextFields } from "./log-context.js"
import { isQuietPath, logLevelFor, scrubUrl } from "./logger.config.js"
import { getRequestId } from "./request-id.middleware.js"
import type { ServiceName } from "./service.js"

/** `pino-http` writes the response time under this key (`customAttributeKeys`). */
const LATENCY_KEY = "latency_ms"

const PROBLEM_CODE_KEY = Symbol("problemCode")

type RequestWithProblem = Request & { [PROBLEM_CODE_KEY]?: ProblemCode }

/**
 * `ProblemDetailsFilter` records the problem it rendered so the access log
 * carries the same `code` the client received. The filter always runs before
 * the response finishes, which is when the access line is built.
 */
export function setProblemCode(request: Request, code: ProblemCode): void {
  ;(request as RequestWithProblem)[PROBLEM_CODE_KEY] = code
}

function getProblemCode(request: Request): ProblemCode | undefined {
  return (request as RequestWithProblem)[PROBLEM_CODE_KEY]
}

/**
 * One flat JSON line per request, and the request id bound to every line
 * logged while it runs. `quietReqLogger` and `quietResLogger` replace the
 * serialised `req`/`res` objects with the fields below, so a line is one flat
 * record and no header ever reaches the log.
 *
 * The same root logger serves the worker, where `mixin` puts a job's queue,
 * name and id — and the id of the request that enqueued it — on every line
 * the job writes (`runJob`, `log-context.ts`).
 */
export function requestLogOptions(
  service: ServiceName,
  nodeEnv: Parameters<typeof logLevelFor>[0],
  pretty: boolean
): Options {
  return {
    ...lineOptions(service, logLevelFor(nodeEnv)),
    mixin: logContextFields,
    // Reuse the id `requestIdMiddleware` already echoed in `X-Request-Id`
    // and in every problem body, so all three name the same request.
    genReqId: (request) => getRequestId(request as Request),
    quietReqLogger: true,
    quietResLogger: true,
    customAttributeKeys: { reqId: "request_id", responseTime: LATENCY_KEY },
    customLogLevel: (request, response, error) =>
      accessLogLevel(request as Request, response as Response, error),
    customSuccessObject: (request, response, value) =>
      accessLog(request as Request, response as Response, value),
    customErrorObject: (request, response, error, value) => ({
      ...accessLog(request as Request, response as Response, value),
      err: error,
    }),
    customSuccessMessage: () => "request",
    customErrorMessage: () => "request",
    ...(pretty ? { transport: prettyTransport() } : {}),
  }
}

function accessLogLevel(
  request: Request,
  response: Response,
  error: Error | undefined
): Level {
  if (error || response.statusCode >= 500) return "error"
  if (response.statusCode >= 400) return "warn"
  // Below the production level, so a healthy probe stays out of the stream
  // while a failing one has already been raised above.
  if (isQuietPath(request.originalUrl ?? request.url ?? "")) return "debug"
  return "info"
}

function accessLog(
  request: Request,
  response: Response,
  value: unknown
): Record<string, unknown> {
  const route = (request as Request & { route?: { path?: unknown } }).route
    ?.path
  return {
    method: request.method,
    path: scrubUrl(request.originalUrl ?? request.url ?? ""),
    ...(typeof route === "string" ? { route } : {}),
    status: response.statusCode,
    [LATENCY_KEY]: (value as Record<string, unknown> | null)?.[LATENCY_KEY],
    ...tenantFields(request),
    ...problemFields(request),
  }
}

/** Whatever the guards resolved; absent on public and unmatched routes. */
function tenantFields(request: Request): Record<string, unknown> {
  const context = getWorkspaceContext(request)
  const actor = getActor(request)
  return {
    ...(context?.workspaceId ? { workspace_id: context.workspaceId } : {}),
    ...(context?.projectId ? { project_id: context.projectId } : {}),
    ...(context?.role ? { member_role: context.role } : {}),
    ...(actor
      ? {
          actor: actor.kind,
          ...(actor.kind === "user"
            ? { user_id: actor.userId }
            : { service_token_id: actor.tokenId }),
        }
      : {}),
  }
}

function problemFields(request: Request): Record<string, unknown> {
  const code = getProblemCode(request)
  return code ? { code } : {}
}

function prettyTransport() {
  return {
    target: "pino-pretty",
    options: {
      colorize: true,
      singleLine: true,
      translateTime: "HH:MM:ss.l",
      timestampKey: "ts",
      ignore: "pid,hostname,service",
    },
  }
}
