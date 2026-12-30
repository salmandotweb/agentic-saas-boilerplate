import { Processor, WorkerHost } from "@nestjs/bullmq"
import { Logger } from "@nestjs/common"
import { DelayedError, type Job, UnrecoverableError } from "bullmq"
import { z } from "zod"

import { apiConfig } from "../../common/api.config.js"
import { TenantScopes } from "../../common/tenant/tenant-scopes.js"
import type { MessageRow } from "../../database/schema/index.js"
import { queueConfig } from "../../queue/queue.config.js"
import { QUEUES } from "../../queue/queue.constants.js"
import { type JobResult, runJob, UnknownJobError } from "../../queue/run-job.js"
import type { ProviderMessage } from "../ai/core/providers/ai-provider.js"
import { AiProviderRegistry } from "../ai/core/providers/ai-provider-registry.js"
import { ProviderError } from "../ai/core/providers/provider-error.js"
import { chatConfig } from "./chat.config.js"
import { historyMessages } from "./core/history.js"
import {
  closeToolCalls,
  REPLY_FAILURES,
  type ReplyOutcome,
  replyOutcome,
} from "./core/reply-outcome.js"
import { type ReplyRun, runReply } from "./core/reply-run.js"
import { ReplyWriter } from "./core/reply-writer.js"
import { partsOfStoredStream } from "./core/stored-stream.js"
import { MessageChunksRepository } from "./message-chunks.repository.js"
import { MessagesRepository } from "./messages.repository.js"
import { REPLY_JOB, type ReplyJobData, replyJobSchema } from "./reply.job.js"
import { ChatToolRegistry } from "./tools/tool-registry.js"

type ReplyJob = Job<ReplyJobData, JobResult, string>

/** A claimed reply, with what its model is given and where its stream stands. */
interface Claimed {
  reply: MessageRow
  history: ProviderMessage[]
  /** The last stream position already written for it. */
  lastSeq: number
}

/**
 * What an append finds when the reply is no longer `streaming`: it was
 * settled without this worker — a stop nobody answered in time
 * (`chatConfig.stopGraceMs`), or another delivery — so there is nothing more
 * to write and nothing to retry.
 */
class ReplySettledError extends Error {
  constructor() {
    super("The reply was settled by someone else.")
    this.name = "ReplySettledError"
  }
}

/**
 * Consumer side of chat (scope 11, ADR-010, ADR-014): one reply per `reply`
 * job — the model calls and the tool calls between them. Registered only in
 * `chat-worker.module.ts`, which only `WorkerModule` imports, so the HTTP
 * process never holds a credential or a model's answer in flight.
 *
 * Each job, inside `runJob`:
 *
 * 1. **Claims** the reply — `streaming`, in a short tenant scope — and reads
 *    the conversation so far. One that is settled already (stopped before a
 *    worker took it, among them), or gone with its Workspace, is never
 *    written again. A reply a delivery that never settled left behind starts
 *    over: its stream's events are cleared and a `reset` tells its readers
 *    to clear what they showed.
 * 2. **Runs the loop outside any scope** (`runReply`), since a model call can
 *    take minutes and a scope would hold its pooled connection throughout
 *    (`OutboundHttp` refuses inside one). As the model writes, the events
 *    are appended to `message_chunks` in short scopes, the text gathered
 *    into one row every `chatConfig.flushMs`, each append holding the
 *    reply's row `streaming` so a settled reply never gains an event; a tool
 *    runs in a short scope
 *    of its own, with the permissions of the Member the reply answers
 *    (`ChatToolRegistry`). Once a second the reply's row is read for a
 *    Member's stop, which aborts the model call.
 * 3. **Settles** it in a last short scope: its parts, usage and state
 *    written to the message and its stream's events deleted, in one
 *    transaction — the message is the truth, the events were its transport.
 *
 * A retryable provider failure before anything was written is thrown while
 * the `chat` queue's short ladder has attempts left, the reply still
 * `streaming`; after the first event a retry would show a reader the reply
 * twice, so it settles `failed` with what was written. A call the provider's
 * open circuit refused was never made, and waits for the circuit without
 * spending an attempt.
 *
 * **No reply is left `streaming` by a job that will not run again.** An
 * attempt that fails with the reply open — its stream could not be written,
 * the claim or the settlement failed — is retried, and starts the reply
 * over; the last one settles it `failed` with what its stream held before
 * it rethrows. A worker that dies outright never reaches that line: its
 * reply is settled by the stop its reader asks for
 * (`MessagesService.settleUnanswered`) or, when nobody asks, by the
 * scheduled sweep (`StuckRepliesService`). Nothing here logs a message or a
 * tool's arguments.
 */
@Processor(QUEUES.CHAT, queueConfig.workers[QUEUES.CHAT])
export class ChatProcessor extends WorkerHost {
  private readonly logger = new Logger(ChatProcessor.name)

  constructor(
    private readonly scopes: TenantScopes,
    private readonly messages: MessagesRepository,
    private readonly chunks: MessageChunksRepository,
    private readonly providers: AiProviderRegistry,
    private readonly tools: ChatToolRegistry
  ) {
    super()
  }

  async process(job: ReplyJob, token?: string): Promise<JobResult> {
    return runJob(this.logger, job, () => this.reply(job, token))
  }

  private async reply(
    job: ReplyJob,
    token: string | undefined
  ): Promise<JobResult> {
    if (job.name !== REPLY_JOB) {
      throw new UnknownJobError(QUEUES.CHAT, job.name)
    }

    // Re-validate: this job may have been written by an older deploy.
    const payload = replyJobSchema.safeParse(job.data)
    if (!payload.success) {
      throw new UnrecoverableError(
        `Invalid ${REPLY_JOB} payload:\n${z.prettifyError(payload.error)}`
      )
    }
    const { workspaceId, messageId } = payload.data
    try {
      return await this.write(job, token, workspaceId, messageId)
    } catch (error) {
      if (leavesReplyOpen(error) && !attemptsRemain(job)) {
        await this.abandon(workspaceId, messageId)
      }
      throw error
    }
  }

  /** One attempt at the reply: the claim, the loop and the settlement. */
  private async write(
    job: ReplyJob,
    token: string | undefined,
    workspaceId: string,
    messageId: string
  ): Promise<JobResult> {
    const claimed = await this.inScope(workspaceId, () =>
      this.claim(workspaceId, messageId)
    )
    if (!claimed) return { items: 0 }
    const { reply } = claimed

    // Stopped between the claim of an earlier delivery and this one.
    if (reply.cancelRequestedAt) {
      await this.settle(
        workspaceId,
        messageId,
        replyOutcome({ kind: "cancelled" }, [], null)
      )
      return { items: 1 }
    }
    const stop = new AbortController()
    const writer = new ReplyWriter(
      claimed.lastSeq,
      chatConfig.flushMs,
      (batch) =>
        this.inScope(workspaceId, async () => {
          if (!(await this.messages.holdStreaming(workspaceId, messageId))) {
            throw new ReplySettledError()
          }
          await this.chunks.append(workspaceId, messageId, batch)
        }),
      // The stream cannot be written: stop the model call; the job fails below.
      () => stop.abort()
    )
    const watch = this.watchForStop(workspaceId, messageId, stop)
    let run: ReplyRun
    try {
      run = await this.run(claimed, writer, stop.signal)
    } catch (error) {
      // The loop's own write found the reply settled without this worker.
      if (error instanceof ReplySettledError) return { items: 0 }
      throw error
    } finally {
      clearInterval(watch)
      await writer.close()
    }
    if (writer.failure) {
      if (writer.failure.error instanceof ReplySettledError) return { items: 0 }
      // The reply stays `streaming`, and the next delivery starts it over.
      throw writer.failure.error
    }

    const failure = run.failure
    if (failure?.retryable && !writer.wrote) {
      if (neverSent(failure) && token) {
        await job.moveToDelayed(Date.now() + failure.retryAfterMs, token)
        throw new DelayedError()
      }
      // Retried on the `chat` queue's ladder; the reply stays `streaming`.
      if (attemptsRemain(job)) throw failure
    }

    const settled = await this.settle(
      workspaceId,
      messageId,
      replyOutcome(run.end, writer.parts, run.usage)
    )
    // A failed call fails the job too, and keeps it: the reply is settled,
    // so nothing is retried.
    if (failure) throw new UnrecoverableError(failure.message)
    return { items: settled ? 1 : 0 }
  }

  /** The loop, outside any tenant scope. */
  private async run(
    claimed: Claimed,
    writer: ReplyWriter,
    signal: AbortSignal
  ): Promise<ReplyRun> {
    const { reply } = claimed
    const { workspaceId } = reply
    // The Member the reply answers; null once their account is gone, and
    // then there is no one to run a tool as, so the model is offered none.
    const userId = reply.createdBy
    let resolved: ReturnType<AiProviderRegistry["resolve"]>
    try {
      resolved = this.providers.resolve(reply.model ?? "")
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error
      // No provider for the binding in this worker.
      return {
        end: { kind: "provider_error", code: error.code },
        usage: null,
        failure: error,
      }
    }
    return runReply({
      provider: resolved.provider,
      model: resolved.model,
      system: chatConfig.systemPrompt,
      maxOutputTokens: chatConfig.maxOutputTokens,
      maxSteps: chatConfig.maxSteps,
      history: claimed.history,
      tools: {
        definitions: userId ? this.tools.definitions : [],
        titleOf: (name) => this.tools.titleOf(name),
        run: (name, input) =>
          userId
            ? this.tools.run(name, input, { workspaceId, userId })
            : Promise.resolve({
                ok: false,
                error: "There is no member to run this tool for.",
                summary: "This tool isn't available.",
              }),
      },
      emit: (event) => writer.emit(event),
      signal,
    })
  }

  /**
   * The claim, and what the reply starts from. A reply that already has
   * stream events was begun by a delivery that never settled: its events are
   * deleted and a `reset` written at the next position, so a reader at any
   * earlier position is told to start over.
   */
  private async claim(
    workspaceId: string,
    messageId: string
  ): Promise<Claimed | null> {
    const reply = await this.messages.claim(workspaceId, messageId)
    // A reply with no conversation was stripped by its conversation's
    // deletion, which a reply in flight refuses: nothing to write.
    if (!reply || reply.conversationId === null) return null
    let lastSeq = await this.chunks.lastSeq(workspaceId, messageId)
    if (lastSeq > 0) {
      await this.chunks.deleteForMessage(workspaceId, messageId)
      lastSeq += 1
      await this.chunks.append(workspaceId, messageId, [
        { seq: lastSeq, kind: "reset", payload: {} },
      ])
    }
    const rows = await this.messages.history(
      workspaceId,
      reply.conversationId,
      chatConfig.historyMessages
    )
    return { reply, history: historyMessages(rows), lastSeq }
  }

  /**
   * Reads the reply's row every `cancelPollMs` for a Member's stop, and
   * aborts the model call when it finds one. A read that fails is left to
   * the next: a stop a second late is still a stop.
   */
  private watchForStop(
    workspaceId: string,
    messageId: string,
    stop: AbortController
  ): NodeJS.Timeout {
    let reading = false
    return setInterval(() => {
      if (reading || stop.signal.aborted) return
      reading = true
      this.inScope(workspaceId, () =>
        this.messages.cancelRequested(workspaceId, messageId)
      )
        .then((requested) => {
          if (requested) stop.abort()
        })
        .catch((error: unknown) => {
          this.logger.warn(
            { workspace_id: workspaceId, message_id: messageId, err: error },
            "a reply's stop could not be read"
          )
        })
        .finally(() => {
          reading = false
        })
    }, chatConfig.cancelPollMs)
  }

  /**
   * The settlement, once, with the stream's events deleted in the same
   * transaction. Null when another delivery settled it first.
   */
  private settle(
    workspaceId: string,
    messageId: string,
    outcome: ReplyOutcome
  ): Promise<MessageRow | null> {
    return this.inScope(workspaceId, async () => {
      const settled = await this.messages.settle(
        workspaceId,
        messageId,
        outcome
      )
      if (settled) await this.chunks.deleteForMessage(workspaceId, messageId)
      return settled
    })
  }

  /**
   * Settles a reply its last attempt left `streaming`: `failed`, with what
   * its stream held, so its conversation takes the next message. It never
   * throws — the attempt's own error is the job's — and a database that is
   * still away leaves the reply to its reader's stop or the scheduled sweep.
   */
  private async abandon(workspaceId: string, messageId: string): Promise<void> {
    try {
      await this.inScope(workspaceId, async () => {
        const stored = await this.chunks.listForMessage(workspaceId, messageId)
        const settled = await this.messages.settle(workspaceId, messageId, {
          state: "failed",
          parts: closeToolCalls(partsOfStoredStream(stored)),
          failure: REPLY_FAILURES.interrupted,
          inputTokens: null,
          outputTokens: null,
        })
        if (settled) await this.chunks.deleteForMessage(workspaceId, messageId)
      })
    } catch (error) {
      this.logger.warn(
        { workspace_id: workspaceId, message_id: messageId, err: error },
        "a reply out of attempts could not be settled"
      )
    }
  }

  /** A short scope of the job's Workspace, at the `mutation` timeout. */
  private inScope<T>(workspaceId: string, fn: () => Promise<T>): Promise<T> {
    return this.scopes.run(
      { workspaceId, statementTimeoutMs: apiConfig.statementTimeouts.mutation },
      fn
    )
  }
}

/**
 * A call the provider's open circuit refused (`OutboundHttp`): it has a wait
 * and no status, because it was never sent.
 */
function neverSent(
  failure: ProviderError
): failure is ProviderError & { retryAfterMs: number } {
  return failure.retryAfterMs !== undefined && failure.status === undefined
}

/**
 * Whether an attempt that threw this may have left its reply `streaming`.
 * Not a job set aside for a provider's circuit, which runs again without
 * spending an attempt, nor a failure thrown after the reply was settled.
 */
function leavesReplyOpen(error: unknown): boolean {
  return !(error instanceof DelayedError || error instanceof UnrecoverableError)
}

/** Whether BullMQ will deliver the job again after this attempt fails. */
function attemptsRemain(job: ReplyJob): boolean {
  return job.attemptsMade + 1 < (job.opts?.attempts ?? 1)
}
