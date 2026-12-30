import { randomUUID } from "node:crypto"

import type { NextFunction, Request, Response } from "express"

export const REQUEST_ID_HEADER = "X-Request-Id"

/**
 * Clients may supply their own id; keep it only when it is safe to echo. A
 * job's `requestId` is held to it too (`jobContextSchema`).
 */
export const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/

const REQUEST_ID_KEY = Symbol("requestId")

type RequestWithId = Request & { [REQUEST_ID_KEY]?: string }

export function newRequestId(): string {
  return `req_${randomUUID().replaceAll("-", "")}`
}

/** The id assigned by `requestIdMiddleware` (generated when it did not run). */
export function getRequestId(request: Request): string {
  const tagged = request as RequestWithId
  tagged[REQUEST_ID_KEY] ??= newRequestId()
  return tagged[REQUEST_ID_KEY]
}

/**
 * Echoes `X-Request-Id` (generated when absent) so every response, problem
 * body and log line can be correlated. Registered first in `configureApp`,
 * before any parser can fail.
 */
export function requestIdMiddleware(
  request: Request,
  response: Response,
  next: NextFunction
) {
  const incoming = request.header(REQUEST_ID_HEADER)
  const id =
    incoming && REQUEST_ID_PATTERN.test(incoming) ? incoming : newRequestId()
  ;(request as RequestWithId)[REQUEST_ID_KEY] = id
  response.setHeader(REQUEST_ID_HEADER, id)
  next()
}
