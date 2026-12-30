import type { ChatStreamEvent } from "@acme/shared/constants/enums"

/**
 * One server-sent event, as the bytes of `GET /messages/:messageId/stream`
 * (ADR-014): `id` is the event's position, which a reader passes back as
 * `?after=` to carry on, and is absent on `done`. The data is one line of
 * JSON, which has no raw line break to split it.
 */
export function sseEvent(
  event: ChatStreamEvent,
  data: unknown,
  id?: number
): string {
  const lines = [`event: ${event}`]
  if (id !== undefined) lines.push(`id: ${id}`)
  lines.push(`data: ${JSON.stringify(data)}`)
  return `${lines.join("\n")}\n\n`
}

/** A comment line: read by no client, it keeps a proxy from closing the stream. */
export function sseComment(text: string): string {
  return `: ${text.replace(/[\r\n]+/g, " ")}\n\n`
}

/** The headers a stream answers with: never cached, never buffered. */
export const SSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  // nginx and the proxies that follow its convention hold a response back
  // until it is whole unless told not to.
  "X-Accel-Buffering": "no",
} as const
