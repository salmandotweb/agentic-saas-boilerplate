import { AsyncLocalStorage } from "node:async_hooks"

import type { NextFunction, Request, Response } from "express"

import { getRequestId } from "./request-id.middleware.js"

/** The fields every line a job writes carries, from `runJob`. */
export interface JobLogFields {
  queue: string
  /** The job's name, such as `send-mail`. */
  job: string
  job_id: string | undefined
}

/**
 * What the code running now is doing on behalf of: a request, a job, or a
 * job a request enqueued. Held for the whole async chain, so a service deep
 * inside either can read it without being handed it.
 */
interface LogContext {
  requestId?: string | undefined
  job?: JobLogFields | undefined
}

const storage = new AsyncLocalStorage<LogContext>()

/**
 * The id of the request the current code serves — the one `X-Request-Id`
 * echoes — or, inside a job, the id of the request that enqueued it.
 * `undefined` in a job no request enqueued, and at boot.
 *
 * A producer reads it when it builds a job's payload (`jobContext()` in
 * `queue/run-job.ts`), which is how a request's id reaches the log lines of
 * the work it queued: sign-up's `verify-email` and an account mail have no
 * `WorkspaceContext` to carry it, so it cannot come from the tenant scope.
 */
export function currentRequestId(): string | undefined {
  return storage.getStore()?.requestId
}

/**
 * Runs `fn` as a job's: every line logged inside it carries `fields` and,
 * when a request enqueued the job, that request's id (`logContextFields`,
 * pino's `mixin`). A job the job enqueues carries the same request id on.
 */
export function inJobContext<T>(
  fields: JobLogFields & { requestId?: string | undefined },
  fn: () => T
): T {
  const { requestId, ...job } = fields
  return storage.run({ requestId, job }, fn)
}

/**
 * The fields pino merges into every line (`mixin` in `request-log.ts`):
 * inside a job its queue, name and id, and the enqueuing request's id.
 * Nothing on a request's own lines, whose `request_id` `pino-http` already
 * binds to the request's logger — a second copy would be a duplicate key.
 */
export function logContextFields(): Record<string, unknown> {
  const context = storage.getStore()
  if (!context?.job) return {}
  return {
    ...context.job,
    ...(context.requestId ? { request_id: context.requestId } : {}),
  }
}

/**
 * Opens a request's log context. Mounted by `LoggerModule` as a Nest
 * middleware, which Nest registers after the body parsers: an
 * `AsyncLocalStorage` entered before them is lost while they read the body,
 * which is why `requestIdMiddleware` assigns the id and this, later, holds
 * it for the rest of the request.
 */
export function requestContextMiddleware(
  request: Request,
  _response: Response,
  next: NextFunction
): void {
  storage.run({ requestId: getRequestId(request) }, next)
}
