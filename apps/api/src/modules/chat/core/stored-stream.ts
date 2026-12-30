import {
  applyChatPartEvent,
  type ChatPartEvent,
  chatStreamDataSchemas,
  type MessagePart,
} from "@acme/shared/schemas"

/** One stored event of a reply's stream, as `message_chunks` holds it. */
export interface StoredChunk {
  kind: string
  payload: unknown
}

const PART_KINDS = ["text", "tool_call", "tool_result"] as const

/** A stored event as the reducer takes it, or null for one it cannot read. */
function partEvent(chunk: StoredChunk): ChatPartEvent | null {
  const kind = PART_KINDS.find((each) => each === chunk.kind)
  if (!kind) return null
  const data = chatStreamDataSchemas[kind].safeParse(chunk.payload)
  return data.success
    ? ({ event: kind, data: data.data } as ChatPartEvent)
    : null
}

/**
 * The parts a reply's stored stream amounts to (ADR-014), for the paths
 * that settle a reply no worker is writing any more — a job out of attempts,
 * a stop nobody answered, the scheduled sweep of replies whose job is gone —
 * and so have no writer to ask. The events, in
 * order, through the reducer the worker and every reader build parts with
 * (`applyChatPartEvent`): a `reset` clears what came before it, as it does
 * on a page, and an event that cannot be read is left out. Pure.
 */
export function partsOfStoredStream(
  chunks: readonly StoredChunk[]
): MessagePart[] {
  let parts: MessagePart[] = []
  for (const chunk of chunks) {
    if (chunk.kind === "reset") {
      parts = []
      continue
    }
    const event = partEvent(chunk)
    if (event) parts = applyChatPartEvent(parts, event)
  }
  return parts
}
