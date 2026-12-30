import {
  applyChatPartEvent,
  type ChatPartEvent,
  type MessagePart,
} from "@acme/shared/schemas"

import type { MessageChunkKind } from "../../../database/schema/index.js"

/** One stream event with its position, as it is stored. */
export interface WrittenChunk {
  seq: number
  kind: MessageChunkKind
  payload: Record<string, unknown>
}

/**
 * What a reply's worker holds while the model writes (ADR-014): the reply's
 * `parts` so far, and the stream events not yet stored.
 *
 * Text is gathered for `flushMs` and stored as one event — a row per token
 * would be a transaction per token — while a tool call and its result are
 * stored at once, so a reader sees a step begin when it begins. Each event
 * takes the next `seq`; writes go out one after another, in order, through
 * `write`. `parts` is built with `applyChatPartEvent`, the reducer a page
 * uses on the same events, so what settles is what a reader accumulated.
 *
 * A failed write is kept (`failure`) and reported once through `onFailure`:
 * the stream is broken and the reply cannot go on.
 */
export class ReplyWriter {
  private current: MessagePart[] = []
  private pendingText = ""
  private queued: WrittenChunk[] = []
  private timer: NodeJS.Timeout | undefined
  private writing: Promise<void> = Promise.resolve()
  private seq: number
  private emitted = false
  private broken: { error: unknown } | undefined

  constructor(
    /** The last position already written for this message. */
    lastSeq: number,
    private readonly flushMs: number,
    private readonly write: (chunks: WrittenChunk[]) => Promise<void>,
    private readonly onFailure: (error: unknown) => void
  ) {
    this.seq = lastSeq
  }

  /** The reply so far. */
  get parts(): readonly MessagePart[] {
    return this.current
  }

  /** Whether this attempt has produced anything a reader could have seen. */
  get wrote(): boolean {
    return this.emitted
  }

  /** The write that failed, if one did. */
  get failure(): { error: unknown } | undefined {
    return this.broken
  }

  async emit(event: ChatPartEvent): Promise<void> {
    if (this.broken) throw this.broken.error
    this.current = applyChatPartEvent(this.current, event)
    if (event.event === "text") {
      if (event.data.delta.length === 0) return
      this.emitted = true
      this.pendingText += event.data.delta
      this.timer ??= setTimeout(() => void this.flush(), this.flushMs)
      return
    }
    this.emitted = true
    this.takeText()
    this.queued.push({
      seq: (this.seq += 1),
      kind: event.event,
      payload: event.data,
    })
    await this.flush()
    // `flush` may have set it: read it afresh, past the narrowing above.
    const failed = this.failure
    if (failed) throw failed.error
  }

  /** Stores what is waiting; resolves once every write so far has finished. */
  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
    this.takeText()
    const batch = this.queued
    this.queued = []
    if (batch.length > 0 && !this.broken) {
      this.writing = this.writing.then(async () => {
        if (this.broken) return
        try {
          await this.write(batch)
        } catch (error) {
          this.broken = { error }
          this.onFailure(error)
        }
      })
    }
    return this.writing
  }

  /**
   * Stops the timer and waits for the writes in flight. What is still
   * gathered is not stored: the reply is settling, and the settled message
   * carries it.
   */
  async close(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
    await this.writing
  }

  private takeText(): void {
    if (this.pendingText.length === 0) return
    this.queued.push({
      seq: (this.seq += 1),
      kind: "text",
      payload: { delta: this.pendingText },
    })
    this.pendingText = ""
  }
}
