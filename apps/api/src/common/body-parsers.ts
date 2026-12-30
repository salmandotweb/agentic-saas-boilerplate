import type { INestApplication } from "@nestjs/common"
import { json, raw } from "express"
import type { NextFunction, Request, Response } from "express"

import { getRequestId } from "../telemetry/request-id.middleware.js"

import { API_BASE_PATH } from "./api.constants.js"
import { apiConfig } from "./api.config.js"
import { renderProblem } from "./problems/problem-details.filter.js"
import { Problems } from "./problems/problem.exception.js"

interface BodyParserError extends Error {
  type?: string
  status?: number
  /** The configured limit, in bytes. */
  limit?: number
}

/**
 * The routes whose body is read raw — the bytes that arrived, as a
 * `Buffer` — each with a limit of its own: a payment provider's signed
 * webhook (architecture 11), whose signature is over exactly those bytes, so
 * JSON parsed and serialised again would not verify. An event is a few
 * kilobytes, and none of it is read before the signature holds, so the cap
 * is well below the JSON one.
 */
export const RAW_BODY_ROUTES: Readonly<Record<string, number>> = {
  "/webhooks/dodo": 256 * 1024,
}

/**
 * The raw readers of `RAW_BODY_ROUTES`, then the JSON body parser at one
 * limit for every other route (`apiConfig.bodyLimit`), and the middleware
 * that renders their failures. The raw ones come first, whatever the
 * content type, and the JSON parser then skips a body already read, as
 * Nest's default parser, registered after all of them, does.
 */
export function registerBodyParsers(app: INestApplication): void {
  for (const [path, limit] of Object.entries(RAW_BODY_ROUTES)) {
    app.use(`${API_BASE_PATH}${path}`, raw({ type: () => true, limit }))
  }
  app.use(json({ limit: apiConfig.bodyLimit }))
  app.use(bodyErrorMiddleware)
}

/**
 * Renders body-parser failures as problem+json. These happen before any
 * controller exists, so no exception filter can catch them.
 */
export function bodyErrorMiddleware(
  error: BodyParserError,
  request: Request,
  response: Response,
  next: NextFunction
): void {
  const problem = problemFor(error)
  if (!problem) {
    next(error)
    return
  }
  renderProblem(response, problem, getRequestId(request))
}

function problemFor(error: BodyParserError) {
  switch (error.type) {
    case "entity.too.large":
      return Problems.payloadTooLarge(
        error.limit
          ? `The body is larger than the ${sizeOf(error.limit)} limit.`
          : "The body is larger than the limit."
      )
    case "entity.parse.failed":
    case "charset.unsupported":
    case "encoding.unsupported":
    case "request.aborted":
    case "stream.encoding.set":
      return Problems.validation(
        [{ path: "body", message: error.message, code: error.type }],
        "The request body could not be read."
      )
    default:
      return null
  }
}

/** A limit as the refusal says it: whole megabytes, or kilobytes below one. */
function sizeOf(bytes: number): string {
  const megabyte = 1024 * 1024
  return bytes >= megabyte
    ? `${Math.round(bytes / megabyte)} MB`
    : `${Math.round(bytes / 1024)} KB`
}
