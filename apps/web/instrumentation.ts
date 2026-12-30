import { REQUEST_ID_HEADER } from "@acme/shared/constants"
import type { Instrumentation } from "next"

import { createErrorDedupe } from "./lib/error-dedupe"

/** Module scope: the window is only useful if it outlives one request. */
const alreadyReported = createErrorDedupe()

/**
 * Every server-side error Next.js catches, as one JSON line in the same shape
 * the API writes. The `digest` here is the reference `app/error.tsx` shows the
 * user, which is the only way back from their screenshot to this line.
 */
export const onRequestError: Instrumentation.onRequestError = async (
  error,
  request,
  context
) => {
  const requestId = headerValue(request.headers, REQUEST_ID_HEADER)
  if (alreadyReported(dedupeKey(requestId, error))) return

  // Imported lazily: this module is also loaded in the Edge runtime, and
  // neither the logger nor the scrubber belongs in that bundle unless
  // something has actually failed.
  const { errorFields, log } = await import("./lib/logger")
  const { scrubUrl } = await import("@acme/shared/logging")

  log.error("server error", {
    request_id: requestId,
    method: request.method,
    // Magic links, invitations and OAuth callbacks carry their credential in
    // the URL; the rest of the path is most of why the line is read.
    path: scrubUrl(request.path),
    route: context.routePath,
    route_type: context.routeType,
    router: context.routerKind,
    ...("renderSource" in context && context.renderSource
      ? { render_source: context.renderSource }
      : {}),
    ...errorFields(error),
  })
}

/** One failure, however many times Next.js hands it to us. */
function dedupeKey(requestId: string | undefined, error: unknown): string {
  const id = requestId ?? "-"
  return error instanceof Error
    ? `${id}:${error.name}:${error.message}`
    : `${id}:${String(error)}`
}

/** Header names arrive lower-cased, and a repeated header arrives as a list. */
function headerValue(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string | undefined {
  const value = headers[name.toLowerCase()]
  return Array.isArray(value) ? value[0] : value
}
