import { Injectable } from "@nestjs/common"
import { ID_PREFIXES } from "@acme/shared/types/ids"

import { auditActorOf } from "../../common/auth/actor.js"
import {
  CursorCodec,
  type Paged,
  type PageRequest,
} from "../../common/http/cursor.js"
import { wireId } from "../../common/http/wire-id.js"
import { IdempotencyRepository } from "../../common/idempotency/idempotency.repository.js"
import { Problems } from "../../common/problems/problem.exception.js"
import { tenantDb } from "../../common/tenant/tenant.storage.js"
import type { WorkspaceContext } from "../../common/tenant/workspace-context.js"
import type { ConversationRow } from "../../database/schema/index.js"
import { AuditService } from "../audit/audit.service.js"
import type { Permission } from "../workspaces/core/roles.js"
import { WorkspacesService } from "../workspaces/workspaces.service.js"
import { chatConfig } from "./chat.config.js"
import { ChatProblems } from "./chat.problems.js"
import { ConversationsRepository } from "./conversations.repository.js"
import { MessageChunksRepository } from "./message-chunks.repository.js"
import { MessagesRepository } from "./messages.repository.js"

/**
 * Where a stored answer carries a conversation's id: `id` on the
 * conversation itself (its create), `conversation_id` on a message (a send
 * and a retry). `remove` forgets the answers that hold either.
 */
const STORED_ANSWER_FIELDS = ["id", "conversation_id"] as const

export interface Conversation {
  id: string
  workspaceId: string
  /** Null until the first message, or a rename, gives it one. */
  title: string | null
  /** The `provider:model` binding its replies run on. */
  model: string
  /** Null once the account that started it is gone. */
  createdBy: string | null
  createdAt: Date
  /** When it was last active. */
  updatedAt: Date
}

export interface CreateConversationInput {
  title?: string | undefined
  /** A binding from `MODEL_CHOICES`; the default when absent. */
  model?: string | undefined
}

/** JSON merge-patch: an absent key keeps its value. */
export interface ConversationPatchInput {
  title?: string | undefined
  model?: string | undefined
}

export function toConversation(row: ConversationRow): Conversation {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    title: row.title,
    model: row.model,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/**
 * Chat conversations (scope 11): a Workspace's, readable by every Member.
 * Each method takes the request's `WorkspaceContext`, so a query cannot scope
 * itself to anything but the caller's Workspace, and:
 *
 * - re-checks the specific permission inside the transaction (`authorize`):
 *   a `viewer` reads (`conversation:read`), a `member` starts, renames and
 *   deletes (`conversation:write`);
 * - records starting and deleting one in the audit log, in the request's
 *   transaction (ADR-009), with ids only in the payload — a conversation's
 *   title and messages are content and never reach it.
 */
@Injectable()
export class ConversationsService {
  constructor(
    private readonly repository: ConversationsRepository,
    private readonly messages: MessagesRepository,
    private readonly chunks: MessageChunksRepository,
    private readonly workspaces: WorkspacesService,
    private readonly audit: AuditService,
    private readonly cursors: CursorCodec,
    private readonly idempotency: IdempotencyRepository
  ) {}

  /** The most recently active first; one keyset page. */
  async list(
    scope: WorkspaceContext,
    page: PageRequest
  ): Promise<Paged<Conversation>> {
    await this.authorize(scope, "conversation:read")
    const { rows, nextCursor } = await this.cursors.read(
      ["conversations", scope.workspaceId],
      page,
      (keyset) => this.repository.listForWorkspace(scope.workspaceId, keyset),
      (row) => [row.cursorAt, row.id]
    )
    return { items: rows.map(toConversation), nextCursor }
  }

  async get(
    scope: WorkspaceContext,
    conversationId: string
  ): Promise<Conversation> {
    await this.authorize(scope, "conversation:read")
    const row = await this.repository.findInWorkspace(
      scope.workspaceId,
      conversationId
    )
    if (!row) throw Problems.notFound("Conversation not found.")
    return toConversation(row)
  }

  async create(
    scope: WorkspaceContext,
    input: CreateConversationInput
  ): Promise<Conversation> {
    const userId = await this.authorize(scope, "conversation:write")
    const row = await this.repository.insert({
      workspaceId: scope.workspaceId,
      title: input.title ?? null,
      model: input.model ?? chatConfig.defaultModel,
      createdBy: userId,
    })
    await this.record(scope, "conversation.created", row)
    return toConversation(row)
  }

  async update(
    scope: WorkspaceContext,
    conversationId: string,
    patch: ConversationPatchInput
  ): Promise<Conversation> {
    await this.authorize(scope, "conversation:write")
    const next: Parameters<ConversationsRepository["update"]>[2] = {}
    if (patch.title !== undefined) next.title = patch.title
    if (patch.model !== undefined) next.model = patch.model
    const updated = await this.repository.update(
      scope.workspaceId,
      conversationId,
      next
    )
    if (!updated) throw Problems.notFound("Conversation not found.")
    return toConversation(updated)
  }

  /**
   * Deletes a conversation and its messages' text. Refused while a reply is
   * being written — its worker would settle a row that is gone. The replies'
   * rows stay, stripped to their usage and with no conversation, because
   * they are the month's count (`chatMessagesPerMonth`): deleting a
   * conversation never gives allowance back.
   *
   * The text has one more copy: a send with an `Idempotency-Key` stored its
   * whole answer, the message in it — replayed for a day, and kept until its
   * row is pruned. Those answers go too, expired or not — the conversation's
   * own and its messages' — so nothing the deletion removed is left in a
   * table or can be read back out of a replay. The same key sent again then
   * runs as a new one, and finds no conversation.
   */
  async remove(scope: WorkspaceContext, conversationId: string): Promise<void> {
    await this.authorize(scope, "conversation:write")
    const { workspaceId } = scope
    const row = await this.repository.lockInWorkspace(
      workspaceId,
      conversationId
    )
    if (!row) throw Problems.notFound("Conversation not found.")
    if (await this.messages.findInFlight(workspaceId, conversationId)) {
      throw ChatProblems.replyInProgress("delete the conversation")
    }
    // A settled reply has no stream events left; this holds a deletion to
    // that whatever a delivery left behind, before the rows they hang on go.
    await this.chunks.deleteForConversation(workspaceId, conversationId)
    await this.messages.detachFromConversation(workspaceId, conversationId)
    await this.repository.delete(workspaceId, conversationId)
    await this.idempotency.forgetAbout(
      workspaceId,
      wireId(ID_PREFIXES.conversation, conversationId),
      STORED_ANSWER_FIELDS
    )
    // `audit_events` has no key to this table, so the event outlives the row.
    await this.record(scope, "conversation.deleted", row)
  }

  /**
   * `permission`, checked against the caller's role as the database has it
   * now, inside the transaction; the caller's user id. These routes take a
   * browser session only, so a service token is refused here as well as at
   * the guard.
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

  /** A `conversation.*` event, in the transaction of the change. */
  private async record(
    scope: WorkspaceContext,
    event: "conversation.created" | "conversation.deleted",
    row: ConversationRow
  ): Promise<void> {
    await this.audit.record(tenantDb(), {
      workspaceId: row.workspaceId,
      event,
      ...auditActorOf(scope.actor),
      payload: { conversation_id: row.id },
    })
  }
}
