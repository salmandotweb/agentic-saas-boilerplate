import { setTimeout as sleep } from "node:timers/promises"

import { HttpException, Injectable, Logger } from "@nestjs/common"
import type { Request, Response } from "express"

import type { WorkspaceContext } from "../../common/tenant/workspace-context.js"
import { chatConfig } from "./chat.config.js"
import { SSE_HEADERS, sseComment, sseEvent } from "./core/sse.js"
import { toMessageDto } from "./dto/message.dto.js"
import { MessagesService, type StreamBatch } from "./messages.service.js"

/**
 * `GET /messages/:messageId/stream` (ADR-014): relays a reply's events from
 * PostgreSQL to one reader as server-sent events. The worker writes the
 * events (`message_chunks`); this reads the ones past the reader's position
 * in short tenant scopes — `MessagesService.readStream`, which re-checks the
 * reader's membership on every read — and holds no transaction and no
 * connection between reads, however long the reply takes.
 *
 * The first read happens before a byte is sent, so an unknown message, a
 * foreign one or a caller who may not read it is an ordinary problem
 * response. After that the response is a stream: it ends with `done` and the
 * settled message, or — when the reader goes away, a read fails or it has
 * been open `stream.maxMs` — without one, and the reader opens it again from
 * the last `id` it saw.
 */
@Injectable()
export class ReplyStreamService {
  private readonly logger = new Logger(ReplyStreamService.name)

  constructor(private readonly messages: MessagesService) {}

  async pipe(
    scope: WorkspaceContext,
    messageId: string,
    after: number,
    request: Request,
    response: Response
  ): Promise<void> {
    const { stream } = chatConfig
    let position = after
    let batch = await this.messages.readStream(scope, messageId, position)

    const gone = new AbortController()
    // `close` on the response: the reader went away, or the stream ended.
    response.once("close", () => gone.abort())
    response.status(200).set(SSE_HEADERS)
    response.flushHeaders()
    // A stream is quiet between events; the socket's idle timer is not for it.
    request.socket.setTimeout(0)

    const openedAt = Date.now()
    let lastEventAt = openedAt
    let lastWriteAt = openedAt
    try {
      for (;;) {
        for (const chunk of batch.chunks) {
          response.write(sseEvent(chunk.kind, chunk.payload, chunk.seq))
          position = chunk.seq
        }
        const now = Date.now()
        if (batch.chunks.length > 0) lastEventAt = lastWriteAt = now
        if (batch.done) {
          response.write(
            sseEvent("done", { message: toMessageDto(batch.done) })
          )
          return
        }
        if (gone.signal.aborted || now - openedAt >= stream.maxMs) return
        if (now - lastWriteAt >= stream.heartbeatMs) {
          response.write(sseComment("keep-alive"))
          lastWriteAt = now
        }
        // A full batch means more is waiting: read on without a pause.
        if (batch.chunks.length < stream.batch) {
          const wait =
            now - lastEventAt >= stream.idleAfterMs
              ? stream.idlePollMs
              : stream.pollMs
          await sleep(wait, undefined, { signal: gone.signal }).catch(
            () => undefined
          )
          if (gone.signal.aborted) return
        }
        const next = await this.read(scope, messageId, position)
        if (!next) return
        batch = next
      }
    } finally {
      response.end()
    }
  }

  /**
   * A read after the stream has begun. A refusal now — the reader lost
   * access, the message is gone — ends the stream without `done`; opening it
   * again answers with the refusal itself. A fault is logged and ends it the
   * same way.
   */
  private async read(
    scope: WorkspaceContext,
    messageId: string,
    position: number
  ): Promise<StreamBatch | null> {
    try {
      return await this.messages.readStream(scope, messageId, position)
    } catch (error) {
      if (!(error instanceof HttpException) || error.getStatus() >= 500) {
        this.logger.error(
          {
            request_id: scope.requestId,
            workspace_id: scope.workspaceId,
            message_id: messageId,
            err: error,
          },
          "a reply's stream could not be read"
        )
      }
      return null
    }
  }
}
