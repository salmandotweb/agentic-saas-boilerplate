import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common"
import type { Request, Response } from "express"
import { ZodError } from "zod"

import {
  PG_CONNECTION_CLASS,
  PG_FOREIGN_KEY_VIOLATION,
  PG_QUERY_CANCELED,
  PG_RESTRICT_VIOLATION,
  PG_UNIQUE_VIOLATION,
  pgErrorOf,
} from "../../database/pg-errors.js"
import { scrubUrl } from "../../telemetry/logger.config.js"
import { getRequestId } from "../../telemetry/request-id.middleware.js"
import { setProblemCode } from "../../telemetry/request-log.js"

import {
  PROBLEM_TYPE_BASE,
  type ProblemCode,
  type ProblemDetails,
} from "./problem-codes.js"
import { ProblemException } from "./problem.exception.js"

const STATUS_TO_CODE: Partial<Record<number, ProblemCode>> = {
  400: "validation_failed",
  401: "unauthenticated",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  412: "precondition_failed",
  413: "payload_too_large",
  422: "validation_failed",
  429: "rate_limited",
  503: "upstream_unavailable",
}

/**
 * Writes a problem as `application/problem+json`. Shared with the body-parser
 * middleware, which fails before any filter can run.
 */
export function renderProblem(
  response: Response,
  problem: ProblemException,
  requestId: string
): void {
  const body: ProblemDetails = {
    type: `${PROBLEM_TYPE_BASE}${problem.code}`,
    title: problem.title,
    status: problem.getStatus(),
    detail: problem.detail,
    code: problem.code,
    request_id: requestId,
    ...(problem.errors ? { errors: problem.errors } : {}),
    ...problem.extensions,
  }
  response.status(body.status)
  response.setHeader("Content-Type", "application/problem+json")
  response.setHeader("Cache-Control", "private, no-store")
  response.setHeader("Referrer-Policy", "no-referrer")
  response.setHeader("X-Request-Id", requestId)
  for (const [name, value] of Object.entries(problem.headers)) {
    response.setHeader(name, value)
  }
  response.json(body)
}

/**
 * Every exception becomes `application/problem+json` with a stable `code` and
 * the request id. Unknown errors never leak their message.
 */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name)

  catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp()
    const request = http.getRequest<Request>()
    const response = http.getResponse<Response>()
    const requestId = getRequestId(request)

    const problem = this.toProblem(exception)
    // Recorded before the response finishes, so the access line carries the
    // same `code` the client received.
    setProblemCode(request, problem.code)
    this.log(exception, problem, request, requestId)
    renderProblem(response, problem, requestId)
  }

  private toProblem(exception: unknown): ProblemException {
    if (exception instanceof ProblemException) {
      return exception
    }
    if (exception instanceof ZodError) {
      return new ProblemException("validation_failed", {
        detail: `${exception.issues.length} ${
          exception.issues.length === 1 ? "field is" : "fields are"
        } invalid.`,
        errors: exception.issues.map((issue) => ({
          path: issue.path.map(String).join("."),
          message: issue.message,
          code: issue.code,
        })),
      })
    }
    if (exception instanceof HttpException) {
      return this.fromHttpException(exception)
    }
    const pg = pgErrorOf(exception)
    if (pg) {
      if (pg.code === PG_UNIQUE_VIOLATION) {
        return new ProblemException("conflict", {
          detail: "A record with the same unique value already exists.",
          cause: exception,
        })
      }
      if (pg.code === PG_FOREIGN_KEY_VIOLATION) {
        return new ProblemException("conflict", {
          detail: "A related record is missing, or is still referenced.",
          cause: exception,
        })
      }
      // The audit log's trigger refused an update or a delete, directly or
      // by cascade. The record is permanent, so the request conflicts with
      // state that cannot change.
      if (pg.code === PG_RESTRICT_VIOLATION) {
        return new ProblemException("conflict", {
          detail:
            "This would change or erase audit events, which are permanent.",
          cause: exception,
        })
      }
      if (
        pg.code === PG_QUERY_CANCELED ||
        pg.code.startsWith(PG_CONNECTION_CLASS)
      ) {
        return new ProblemException("upstream_unavailable", {
          detail: "The database did not answer in time.",
          cause: exception,
        })
      }
    }
    return new ProblemException("internal", {
      detail: "Something went wrong on our side.",
      cause: exception,
    })
  }

  private fromHttpException(exception: HttpException): ProblemException {
    const status = exception.getStatus()
    const code = STATUS_TO_CODE[status] ?? "internal"
    const payload = exception.getResponse()
    const message =
      typeof payload === "string"
        ? payload
        : typeof payload === "object" &&
            payload !== null &&
            "message" in payload
          ? (payload as { message: unknown }).message
          : undefined

    if (code === "validation_failed" && Array.isArray(message)) {
      return new ProblemException(code, {
        detail: `${message.length} ${
          message.length === 1 ? "field is" : "fields are"
        } invalid.`,
        errors: message.map((entry) => ({ message: String(entry) })),
        cause: exception,
      })
    }
    return new ProblemException(code, {
      detail:
        code === "internal"
          ? "Something went wrong on our side."
          : typeof message === "string"
            ? message
            : undefined,
      cause: exception,
    })
  }

  /**
   * Only what the access log cannot carry. Every response already produces
   * one line with its method, path, status, `code`, latency and workspace, so
   * below `500` there is nothing to add: a validation or permission failure
   * is fully described by that line. A server fault is not — it needs its
   * exception.
   */
  private log(
    exception: unknown,
    problem: ProblemException,
    request: Request,
    requestId: string
  ) {
    const status = problem.getStatus()
    if (status < HttpStatus.INTERNAL_SERVER_ERROR) return

    this.logger.error(
      {
        request_id: requestId,
        method: request.method,
        path: scrubUrl(request.originalUrl),
        status,
        code: problem.code,
        // Drizzle wraps the driver error; pino keeps the chain and the stack
        // on this one record.
        err:
          exception instanceof Error ? exception : new Error(String(exception)),
      },
      "request failed"
    )
  }
}
