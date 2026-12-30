import { InjectQueue } from "@nestjs/bullmq"
import { Injectable, Logger } from "@nestjs/common"

import { apiConfig } from "../../common/api.config.js"
import { TenantScopes } from "../../common/tenant/tenant-scopes.js"
import { QUEUES } from "../../queue/queue.constants.js"
import { chatConfig } from "./chat.config.js"
import { closeToolCalls, REPLY_FAILURES } from "./core/reply-outcome.js"
import { partsOfStoredStream } from "./core/stored-stream.js"
import { MessageChunksRepository } from "./message-chunks.repository.js"
import { MessagesRepository } from "./messages.repository.js"
import type { ChatQueue } from "./messages.service.js"
import { replyJobId } from "./reply.job.js"

/**
 * The states of a `reply` job that will never write its reply again:
 * finished either way, or `unknown` — no such job, because its enqueue was
 * lost or its row has aged out. Every other state is a job that still may:
 * running, waiting its turn, waiting out a backoff or a provider's circuit.
 * A state BullMQ adds later is read as alive, which errs towards leaving a
 * reply alone.
 */
const SPENT_JOB_STATES: ReadonlySet<string> = new Set([
  "completed",
  "failed",
  "unknown",
])

/**
 * Settles one Workspace's replies that nobody is writing (ADR-014 § A reply
 * nobody is writing), for the scheduled `sweep-stuck-replies` job.
 *
 * A reply's job settles it on every path it controls (`ChatProcessor`). The
 * paths it does not control leave the reply `queued` or `streaming` for
 * good: a worker killed while BullMQ had already redelivered the job once is
 * failed by the queue itself, with no processor code run; a settlement that
 * could not reach the database; a job that never reached the queue. Such a
 * reply holds its conversation's one in-flight place, so the conversation
 * takes no message until a reader presses stop. This settles it `failed`
 * with the sentence an interrupted reply already carries, and the reply can
 * be tried again.
 *
 * Three things must all be true of a reply before it is touched, so that a
 * worker still writing one is not raced:
 *
 * 1. It has been in flight for longer than `chatConfig.sweep.staleAfterMs`,
 *    on the database's clock.
 * 2. Its job is spent (`SPENT_JOB_STATES`). A long reply whose worker is
 *    alive has a job that is `active`, and one waiting for a retry or a
 *    worker has a job that is `delayed` or `waiting`: both are left alone,
 *    however old.
 * 3. Its stream has gained no event for `chatConfig.sweep.quietMs`. A job
 *    BullMQ failed as stalled may have a worker that only lost its lock and
 *    is still writing; its chunks say so.
 *
 * The job's state is read outside any tenant scope — the queue has its own
 * connections — and the settlement then holds the reply's row and checks the
 * first and third again: an append takes the same row first
 * (`holdStreaming`), so none lands between the check and the settlement.
 * What is left is a worker with a spent job that has written nothing for
 * `quietMs` and is alive all the same — waiting on a model's first word,
 * say. It is taken for gone, and finds the reply settled at its claim or
 * its next write and stops (`MessagesRepository.claim`, `holdStreaming`), as
 * after a stop no worker answered: a settled reply never gains an event.
 *
 * Every stale reply of the Workspace is looked at, a page at a time: the
 * ones left alone do not hide a dead one behind them.
 *
 * Every statement runs in the Workspace's own scope, as the runtime role,
 * under row-level security: a sweep of one Workspace cannot read or settle
 * another's reply. Nothing here logs a message's text.
 */
@Injectable()
export class StuckRepliesService {
  private readonly logger = new Logger(StuckRepliesService.name)

  constructor(
    private readonly scopes: TenantScopes,
    private readonly messages: MessagesRepository,
    private readonly chunks: MessageChunksRepository,
    @InjectQueue(QUEUES.CHAT) private readonly chatQueue: ChatQueue
  ) {}

  /** Settles the Workspace's replies nobody is writing; how many it settled. */
  async sweep(workspaceId: string): Promise<number> {
    const { staleAfterMs, batch } = chatConfig.sweep
    let settled = 0
    let after: string | null = null
    for (;;) {
      const page = await this.inScope(workspaceId, () =>
        this.messages.listStaleInFlight(workspaceId, staleAfterMs, {
          after,
          take: batch,
        })
      )
      for (const messageId of page) {
        const state = await this.chatQueue.getJobState(replyJobId(messageId))
        if (!SPENT_JOB_STATES.has(state)) continue
        const was = await this.inScope(workspaceId, () =>
          this.settle(workspaceId, messageId)
        )
        if (!was) continue
        settled += 1
        this.logger.warn(
          {
            workspace_id: workspaceId,
            message_id: messageId,
            reply_state: was,
            reply_job_state: state,
          },
          "a reply nobody was writing was settled"
        )
      }
      const last = page.at(-1)
      if (page.length < batch || last === undefined) return settled
      after = last
    }
  }

  /**
   * The settlement, in one transaction: `failed`, with what the reply's
   * stream held and its events deleted. Answers the state it was in, or null
   * when it was left alone: settled, or no longer stale, since it was
   * listed, or written to within `quietMs`.
   */
  private async settle(
    workspaceId: string,
    messageId: string
  ): Promise<"queued" | "streaming" | null> {
    const { staleAfterMs, quietMs } = chatConfig.sweep
    const reply = await this.messages.lockStaleInFlight(
      workspaceId,
      messageId,
      staleAfterMs
    )
    if (!reply) return null
    // Held: an append waits for this transaction, so the answer stands.
    if (await this.chunks.writtenWithin(workspaceId, messageId, quietMs)) {
      return null
    }
    if (reply.state === "queued") {
      // Never claimed, so it has no stream to keep.
      const settled = await this.messages.settleQueued(
        workspaceId,
        messageId,
        "failed",
        REPLY_FAILURES.interrupted
      )
      return settled ? "queued" : null
    }
    const stored = await this.chunks.listForMessage(workspaceId, messageId)
    const settled = await this.messages.settle(workspaceId, messageId, {
      state: "failed",
      parts: closeToolCalls(partsOfStoredStream(stored)),
      failure: REPLY_FAILURES.interrupted,
      inputTokens: null,
      outputTokens: null,
    })
    if (!settled) return null
    await this.chunks.deleteForMessage(workspaceId, messageId)
    return "streaming"
  }

  /** A short scope of the Workspace, at the `mutation` timeout. */
  private inScope<T>(workspaceId: string, fn: () => Promise<T>): Promise<T> {
    return this.scopes.run(
      { workspaceId, statementTimeoutMs: apiConfig.statementTimeouts.mutation },
      fn
    )
  }
}
