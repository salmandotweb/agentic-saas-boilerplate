import { InjectQueue } from "@nestjs/bullmq"
import { Injectable, Logger } from "@nestjs/common"
import {
  MESSAGE_IN_FLIGHT_STATES,
  type MessageRole,
  type MessageState,
} from "@acme/shared/constants/enums"
import { parseModelBinding } from "@acme/shared/constants/models"
import type { MessagePart } from "@acme/shared/schemas"
import type { Queue } from "bullmq"

import { apiConfig } from "../../common/api.config.js"
import {
  CursorCodec,
  type Paged,
  type PageRequest,
} from "../../common/http/cursor.js"
import { Problems } from "../../common/problems/problem.exception.js"
import { TenantScopes } from "../../common/tenant/tenant-scopes.js"
import { afterTenantCommit } from "../../common/tenant/tenant.storage.js"
import type { WorkspaceContext } from "../../common/tenant/workspace-context.js"
import type {
  ConversationRow,
  MessageChunkRow,
  MessageRow,
} from "../../database/schema/index.js"
import { queueConfig } from "../../queue/queue.config.js"
import { QUEUES } from "../../queue/queue.constants.js"
import { jobContext } from "../../queue/run-job.js"
import { ProviderAvailability } from "../ai/provider-availability.js"
import type { Permission } from "../workspaces/core/roles.js"
import { WorkspacesService } from "../workspaces/workspaces.service.js"
import { chatConfig } from "./chat.config.js"
import { ChatProblems } from "./chat.problems.js"
import { ConversationsRepository } from "./conversations.repository.js"
import { titleFromMessage } from "./core/history.js"
import { REPLY_FAILURES, replyOutcome } from "./core/reply-outcome.js"
import { partsOfStoredStream } from "./core/stored-stream.js"
import { MessageChunksRepository } from "./message-chunks.repository.js"
import { MessagesRepository } from "./messages.repository.js"
import {
  REPLY_JOB,
  type ReplyJobData,
  replyJobId,
  replyJobSchema,
} from "./reply.job.js"

export type ChatQueue = Queue<ReplyJobData, void, typeof REPLY_JOB>

export interface Message {
  id: string
  workspaceId: string
  conversationId: string
  role: MessageRole
  state: MessageState
  parts: MessagePart[]
  /** The binding a reply ran on; null for a Member's message. */
  model: string | null
  failure: string | null
  inputTokens: number | null
  outputTokens: number | null
  /** The message a reply answers; null for a Member's message. */
  replyTo: string | null
  /** Null once the account that sent it is gone. */
  createdBy: string | null
  createdAt: Date
  completedAt: Date | null
}

/** A sent message and the reply queued for it. */
export interface SentMessage {
  message: Message
  reply: Message
}

/** One read of a reply's stream: the events past a position, or its end. */
export interface StreamBatch {
  chunks: MessageChunkRow[]
  /** The settled message, once there is nothing more to stream. */
  done: Message | null
}

const IN_FLIGHT: readonly MessageState[] = MESSAGE_IN_FLIGHT_STATES

export function isInFlight(state: MessageState): boolean {
  return IN_FLIGHT.includes(state)
}

/**
 * A stored message as the service hands it out. One whose conversation was
 * deleted — a reply kept for its usage alone — is no longer a message anyone
 * can read: it has no conversation to belong to, and reads as absent.
 */
export function toMessage(row: MessageRow): Message {
  if (row.conversationId === null) {
    throw Problems.notFound("Message not found.")
  }
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    conversationId: row.conversationId,
    role: row.role,
    state: row.state,
    parts: row.parts,
    model: row.model,
    failure: row.failure,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    replyTo: row.replyTo,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    completedAt: row.completedAt,
  }
}

/**
 * Chat messages (scope 11, ADR-014): a Member's message, and the reply the
 * worker writes to it. Nothing here reaches a provider — the HTTP process
 * holds no credential (ADR-010) — so a send checks, writes the message and
 * its `queued` reply, and enqueues the reply's job once the rows have
 * committed. Each method takes the request's `WorkspaceContext` and re-checks
 * the caller's permission inside the transaction: reading is
 * `conversation:read`, every Member's; sending, stopping and trying again
 * are `conversation:write`, `member` and up.
 */
@Injectable()
export class MessagesService {
  private readonly logger = new Logger(MessagesService.name)

  constructor(
    private readonly repository: MessagesRepository,
    private readonly chunks: MessageChunksRepository,
    private readonly conversations: ConversationsRepository,
    private readonly workspaces: WorkspacesService,
    private readonly providers: ProviderAvailability,
    private readonly cursors: CursorCodec,
    private readonly scopes: TenantScopes,
    @InjectQueue(QUEUES.CHAT) private readonly queue: ChatQueue
  ) {}

  /** The transcript, oldest first, replaced replies left out; one keyset page. */
  async list(
    scope: WorkspaceContext,
    conversationId: string,
    page: PageRequest
  ): Promise<Paged<Message>> {
    await this.authorize(scope, "conversation:read")
    const { workspaceId } = scope
    const conversation = await this.conversations.findInWorkspace(
      workspaceId,
      conversationId
    )
    if (!conversation) throw Problems.notFound("Conversation not found.")
    const { rows, nextCursor } = await this.cursors.read(
      ["messages", workspaceId, conversationId],
      page,
      (keyset) =>
        this.repository.listForConversation(
          workspaceId,
          conversationId,
          keyset
        ),
      (row) => [row.cursorAt, row.id]
    )
    return { items: rows.map(toMessage), nextCursor }
  }

  async get(scope: WorkspaceContext, messageId: string): Promise<Message> {
    await this.authorize(scope, "conversation:read")
    return toMessage(await this.require(scope.workspaceId, messageId))
  }

  /**
   * Stores a Member's message and queues its reply, in order: the
   * conversation's row is held, so two sends take turns; `409
   * invalid_state_transition` while a reply is still being written, because
   * the history a reply is given must not change under it; `409
   * provider_unavailable` when this deployment's workers have no provider
   * for the conversation's model, so nothing is spent on a job no worker
   * could run; `403 plan_limit_reached` when the month's allowance
   * (`chatMessagesPerMonth`) is used up; then the two rows, the
   * conversation's title if it has none, and the `reply` job once they have
   * committed.
   */
  async send(
    scope: WorkspaceContext,
    conversationId: string,
    content: string
  ): Promise<SentMessage> {
    const userId = await this.authorize(scope, "conversation:write")
    const { workspaceId } = scope
    const conversation = await this.holdConversation(
      workspaceId,
      conversationId,
      "send another message"
    )
    await this.assertCanReply(workspaceId, conversation)

    const message = await this.repository.insertSent({
      workspaceId,
      conversationId,
      parts: [{ type: "text", text: content }],
      createdBy: userId,
    })
    const reply = await this.repository.insertReplyAfter({
      workspaceId,
      conversationId,
      role: "assistant",
      state: "queued",
      model: conversation.model,
      replyTo: message.id,
      // The Member the reply answers: its tools run with their permissions.
      createdBy: userId,
    })
    await this.conversations.touch(
      workspaceId,
      conversationId,
      titleFromMessage(content, chatConfig.titleFromMessageLength) || null
    )
    this.enqueue(workspaceId, reply.id)
    return { message: toMessage(message), reply: toMessage(reply) }
  }

  /**
   * Stops a reply. A `queued` one is `cancelled` at once — its job finds
   * nothing to claim. A `streaming` one is marked, and its worker reads the
   * mark within about a second, stops the model call and settles it
   * `cancelled` with what was written — and one whose earlier stop no
   * worker answered is settled here (`settleUnanswered`). A settled one is
   * returned as it is: a stop that lost the race with the reply's end is
   * not an error.
   */
  async cancel(scope: WorkspaceContext, messageId: string): Promise<Message> {
    await this.authorize(scope, "conversation:write")
    const { workspaceId } = scope
    const row = await this.require(workspaceId, messageId)
    if (row.role !== "assistant") throw ChatProblems.notAReply()
    if (!isInFlight(row.state)) return toMessage(row)
    const stopped =
      (await this.repository.settleQueued(
        workspaceId,
        messageId,
        "cancelled",
        null
      )) ??
      (await this.settleUnanswered(workspaceId, messageId)) ??
      (await this.repository.requestCancel(workspaceId, messageId))
    // Neither: it settled between the read and the write.
    return toMessage(stopped ?? (await this.require(workspaceId, messageId)))
  }

  /**
   * Tries a failed or stopped reply again: only the conversation's last
   * message, and only once it has settled `failed` or `cancelled`. The old
   * reply is marked replaced and leaves the transcript; a new `queued` reply
   * to the same message takes its place, for the Member who asked. The
   * provider and the month's allowance are checked as for a send — a retry
   * is a reply started, and counts.
   */
  async retry(scope: WorkspaceContext, messageId: string): Promise<Message> {
    const userId = await this.authorize(scope, "conversation:write")
    const { workspaceId } = scope
    const found = await this.require(workspaceId, messageId)
    if (found.role !== "assistant") throw ChatProblems.notAReply()
    const conversationId = toMessage(found).conversationId
    const conversation = await this.holdConversation(
      workspaceId,
      conversationId,
      "try again"
    )
    // Read again under the conversation's lock: a send or another retry that
    // went first has changed which message is last.
    const last = await this.repository.lastInConversation(
      workspaceId,
      conversationId
    )
    if (
      last?.id !== messageId ||
      (last.state !== "failed" && last.state !== "cancelled")
    ) {
      throw ChatProblems.notRetryable()
    }
    await this.assertCanReply(workspaceId, conversation)

    await this.repository.supersede(workspaceId, messageId)
    const reply = await this.repository.insert({
      workspaceId,
      conversationId,
      role: "assistant",
      state: "queued",
      model: conversation.model,
      replyTo: last.replyTo,
      createdBy: userId,
    })
    await this.conversations.touch(workspaceId, conversationId, null)
    this.enqueue(workspaceId, reply.id)
    return toMessage(reply)
  }

  /**
   * One read of a reply's stream (ADR-014), in a short tenant scope of its
   * own: `GET /messages/:messageId/stream` is a `@TenantStream()` route, so
   * no transaction is pinned for the minutes it stays open. Each read
   * re-checks the caller's membership and permission, so a Member removed
   * while a stream is open reads nothing further. A settled message is the
   * stream's end; otherwise the events past `after`, in order. A reply
   * whose stop has gone unanswered is settled by the read that finds it, so
   * a reader who pressed `Stop` is not left watching a reply nobody is
   * writing.
   */
  async readStream(
    scope: WorkspaceContext,
    messageId: string,
    after: number
  ): Promise<StreamBatch> {
    const { workspaceId } = scope
    return this.scopes.run(
      {
        workspaceId,
        statementTimeoutMs: apiConfig.statementTimeouts.detail,
        context: scope,
      },
      async () => {
        await this.authorize(scope, "conversation:read")
        const row = await this.require(workspaceId, messageId)
        const stopped =
          row.state === "streaming" && row.cancelRequestedAt
            ? await this.settleUnanswered(workspaceId, messageId)
            : null
        const message = toMessage(stopped ?? row)
        if (!isInFlight(message.state)) return { chunks: [], done: message }
        const chunks = await this.chunks.listAfter(
          workspaceId,
          messageId,
          after,
          chatConfig.stream.batch
        )
        return { chunks, done: null }
      }
    )
  }

  /**
   * Settles a streaming reply whose stop no worker answered within
   * `chatConfig.stopGraceMs` (ADR-014 § A reply nobody is writing):
   * `cancelled`, with what its stream held, its events deleted, in the
   * caller's transaction. A worker reads a stop within a second, so one
   * that has not is gone — its process died, or its job ran out of attempts
   * while the database was away — and nothing else would settle the reply
   * before the scheduled sweep does (`StuckRepliesService`, minutes later),
   * leaving its conversation unable to take a message until then. Null for any
   * other reply. The row is held while it happens, and a worker that turns
   * out to be alive finds the reply settled at its next write and stops.
   */
  private async settleUnanswered(
    workspaceId: string,
    messageId: string
  ): Promise<MessageRow | null> {
    const held = await this.repository.lockUnansweredStop(
      workspaceId,
      messageId,
      chatConfig.stopGraceMs
    )
    if (!held) return null
    const stored = await this.chunks.listForMessage(workspaceId, messageId)
    const settled = await this.repository.settle(
      workspaceId,
      messageId,
      replyOutcome({ kind: "cancelled" }, partsOfStoredStream(stored), null)
    )
    if (settled) await this.chunks.deleteForMessage(workspaceId, messageId)
    return settled
  }

  private async require(
    workspaceId: string,
    messageId: string
  ): Promise<MessageRow> {
    const row = await this.repository.findInWorkspace(workspaceId, messageId)
    // A reply kept for its usage after its conversation was deleted is gone
    // to every reader.
    if (!row || row.conversationId === null) {
      throw Problems.notFound("Message not found.")
    }
    return row
  }

  /**
   * The conversation, its row held for the rest of the transaction, with no
   * reply in flight: `404`, or `409` naming what the caller wanted to do.
   */
  private async holdConversation(
    workspaceId: string,
    conversationId: string,
    action: string
  ): Promise<ConversationRow> {
    const conversation = await this.conversations.lockInWorkspace(
      workspaceId,
      conversationId
    )
    if (!conversation) throw Problems.notFound("Conversation not found.")
    if (await this.repository.findInFlight(workspaceId, conversationId)) {
      throw ChatProblems.replyInProgress(action)
    }
    return conversation
  }

  /**
   * `409 provider_unavailable`, then `403 plan_limit_reached`: a reply may
   * start only on a model this deployment's workers can run, and within the
   * month's allowance — counted from the start of the UTC month on the
   * database's clock, with the Workspace row held so two sends take turns.
   */
  private async assertCanReply(
    workspaceId: string,
    conversation: ConversationRow
  ): Promise<void> {
    const binding = parseModelBinding(conversation.model)
    if (!binding || !this.providers.isConfigured(binding.provider)) {
      throw ChatProblems.providerUnavailable()
    }
    await this.workspaces.assertWithinPlan(
      workspaceId,
      "chatMessagesPerMonth",
      () => this.repository.countRepliesThisMonth(workspaceId)
    )
  }

  /**
   * The reply's job, once its row has committed. A job that cannot be queued
   * leaves no reply waiting for a worker that will never come: it is failed
   * at once (`failUnstarted`), and the lost enqueue is reported as every
   * failed callback is.
   */
  private enqueue(workspaceId: string, messageId: string): void {
    // Read now, inside the request, so the job's lines name its request.
    const data = replyJobSchema.parse({
      workspaceId,
      messageId,
      ...jobContext(),
    })
    afterTenantCommit(async () => {
      try {
        await this.queue.add(REPLY_JOB, data, {
          ...queueConfig.jobOptions[QUEUES.CHAT],
          jobId: replyJobId(messageId),
        })
      } catch (error) {
        await this.failUnstarted(workspaceId, messageId)
        throw error
      }
    })
  }

  /**
   * A reply whose job never reached the queue, settled `failed` in a short
   * scope of its own, after the request's has committed: the reader sees a
   * sentence and `Try again` instead of a reply queued forever. It still
   * counts against the month. A worker that did get the job after all and
   * claimed it first keeps it (`settleQueued` is guarded on `queued`).
   */
  private async failUnstarted(
    workspaceId: string,
    messageId: string
  ): Promise<void> {
    try {
      await this.scopes.run(
        {
          workspaceId,
          statementTimeoutMs: apiConfig.statementTimeouts.mutation,
        },
        () =>
          this.repository.settleQueued(
            workspaceId,
            messageId,
            "failed",
            REPLY_FAILURES.notStarted
          )
      )
    } catch (error) {
      this.logger.error(
        { workspace_id: workspaceId, message_id: messageId, err: error },
        "a reply whose job was lost could not be failed"
      )
    }
  }

  /**
   * Checks `permission` against the caller's role, read again inside the
   * transaction; the caller's user id. The routes take a session alone, so a
   * service token never reaches here; one that did is refused.
   */
  private async authorize(
    scope: WorkspaceContext,
    permission: Permission
  ): Promise<string> {
    if (scope.actor.kind !== "user") {
      throw Problems.forbidden("A service token cannot use chat.")
    }
    await this.workspaces.requirePermission(
      scope.workspaceId,
      scope.actor.userId,
      permission
    )
    return scope.actor.userId
  }
}
