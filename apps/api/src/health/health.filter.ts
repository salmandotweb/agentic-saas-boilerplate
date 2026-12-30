import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  ServiceUnavailableException,
} from "@nestjs/common"
import type { HealthCheckResult } from "@nestjs/terminus"
import type { Response } from "express"

/**
 * Readiness is the one route that does not answer problem+json.
 *
 * Terminus puts the actionable reading — which indicator is down, and why —
 * in the body of its `503`, and the global problem filter would replace it
 * with a generic problem document. A platform probe does not care either way,
 * but the operator reading `curl /health` at three in the morning does.
 */
@Catch(ServiceUnavailableException)
export class HealthExceptionFilter implements ExceptionFilter {
  catch(exception: ServiceUnavailableException, host: ArgumentsHost): void {
    const payload = exception.getResponse()
    const response = host.switchToHttp().getResponse<Response>()
    response.setHeader("Cache-Control", "no-store")
    response
      .status(503)
      .json(
        isHealthResult(payload)
          ? payload
          : { status: "error", details: { readiness: { status: "down" } } }
      )
  }
}

/** A string payload is an unexpected exception, and may carry internals. */
function isHealthResult(payload: unknown): payload is HealthCheckResult {
  return (
    typeof payload === "object" &&
    payload !== null &&
    "status" in payload &&
    "details" in payload
  )
}
