import { Injectable } from "@nestjs/common"
import { MESSAGE_IN_FLIGHT_STATES } from "@acme/shared/constants/enums"
import {
  and,
  desc,
  eq,
  getTableColumns,
  gt,
  gte,
  inArray,
  isNull,
  notInArray,
  type SQL,
  sql,
} from "drizzle-orm"

import { tenantDb } from "../../common/tenant/tenant.storage.js"
import type { TenantDb } from "../../database/database.types.js"
import {
  type Keyed,
  type Keyset,
  keysetAfter,
  keysetOrder,
  keysetTimestamp,
} from "../../database/keyset.js"
import {
  type MessageRow,
  messages,
  type NewMessageRow,
} from "../../database/schema/index.js"
import type { ReplyOutcome } from "./core/reply-outcome.js"

/**
 * The first instant of the current calendar month in UTC, on the database's
 * clock: `now()` is the transaction's start, which a new row's `created_at`
 * is stamped from, so a send counts the month its own reply lands in.
 */
function thisMonthStartUtc(): SQL {
  return sql`date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'`
}

const IN_FLIGHT = [...MESSAGE_IN_FLIGHT_STATES]

/** Created at least `ms` ago, on the database's clock. */
function staleSince(ms: number): SQL {
  return sql`${messages.createdAt} <= now() - make_interval(secs => ${ms / 1000})`
}

/**
 * Every query against `messages`, in the tenant scope's transaction
 * (`tenantDb()`, architecture 03 § Repositories): the request's for a send,
 * a cancel and a retry, the job's own short scopes for the worker's claim
 * and settlement. Each is scoped by `workspace_id` as well as by id:
 * row-level security is the floor, the explicit predicate is the index.
 */
@Injectable()
export class MessagesRepository {
  private get db(): TenantDb {
    return tenantDb()
  }

  /** The transcript, oldest first, replaced replies left out: one keyset page. */
  async listForConversation(
    workspaceId: string,
    conversationId: string,
    page: Keyset
  ): Promise<Keyed<MessageRow>[]> {
    const order = [messages.createdAt, messages.id]
    return this.db
      .select({
        ...getTableColumns(messages),
        cursorAt: keysetTimestamp(messages.createdAt),
      })
      .from(messages)
      .where(
        and(
          eq(messages.workspaceId, workspaceId),
          eq(messages.conversationId, conversationId),
          isNull(messages.supersededAt),
          keysetAfter(order, page.after, "asc")
        )
      )
      .orderBy(...keysetOrder(order, "asc"))
      .limit(page.take)
  }

  async findInWorkspace(
    workspaceId: string,
    messageId: string
  ): Promise<MessageRow | null> {
    const [row] = await this.db
      .select()
      .from(messages)
      .where(
        and(eq(messages.id, messageId), eq(messages.workspaceId, workspaceId))
      )
      .limit(1)
    return row ?? null
  }

  /** The conversation's reply that is `queued` or `streaming`, if it has one. */
  async findInFlight(
    workspaceId: string,
    conversationId: string
  ): Promise<MessageRow | null> {
    const [row] = await this.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.workspaceId, workspaceId),
          eq(messages.conversationId, conversationId),
          inArray(messages.state, IN_FLIGHT)
        )
      )
      .limit(1)
    return row ?? null
  }

  /** The transcript's last message: the only reply that may be tried again. */
  async lastInConversation(
    workspaceId: string,
    conversationId: string
  ): Promise<MessageRow | null> {
    const [row] = await this.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.workspaceId, workspaceId),
          eq(messages.conversationId, conversationId),
          isNull(messages.supersededAt)
        )
      )
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(1)
    return row ?? null
  }

  /**
   * The latest `limit` messages a reply's model is given, oldest first:
   * settled ones only, replaced replies left out, so the reply being written
   * is never part of its own history.
   */
  async history(
    workspaceId: string,
    conversationId: string,
    limit: number
  ): Promise<MessageRow[]> {
    const rows = await this.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.workspaceId, workspaceId),
          eq(messages.conversationId, conversationId),
          isNull(messages.supersededAt),
          notInArray(messages.state, IN_FLIGHT)
        )
      )
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(limit)
    return rows.reverse()
  }

  /**
   * The replies started this calendar month, UTC, whatever became of them —
   * failed, stopped and replaced ones included, and ones whose conversation
   * was deleted: the count `chatMessagesPerMonth` limits (scope 06).
   */
  async countRepliesThisMonth(workspaceId: string): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(messages)
      .where(
        and(
          eq(messages.workspaceId, workspaceId),
          eq(messages.role, "assistant"),
          gte(messages.createdAt, thisMonthStartUtc())
        )
      )
    return row?.count ?? 0
  }

  async insert(values: NewMessageRow): Promise<MessageRow> {
    const [row] = await this.db.insert(messages).values(values).returning()
    if (!row) throw new Error("Insert into messages returned no row")
    return row
  }

  /** A Member's message: written whole, so settled as it is stored. */
  async insertSent(
    values: Omit<NewMessageRow, "role" | "state" | "completedAt">
  ): Promise<MessageRow> {
    const [row] = await this.db
      .insert(messages)
      .values({
        ...values,
        role: "user",
        state: "completed",
        completedAt: sql`now()`,
      })
      .returning()
    if (!row) throw new Error("Insert into messages returned no row")
    return row
  }

  /**
   * A reply to a message written in this transaction, stamped one
   * microsecond after it: both would otherwise carry the transaction's
   * `now()`, and the transcript's order would fall to their ids.
   */
  async insertReplyAfter(
    values: Omit<NewMessageRow, "createdAt">
  ): Promise<MessageRow> {
    const [row] = await this.db
      .insert(messages)
      .values({
        ...values,
        createdAt: sql`now() + interval '1 microsecond'`,
      })
      .returning()
    if (!row) throw new Error("Insert into messages returned no row")
    return row
  }

  /**
   * The worker's claim: `streaming`, from `queued` — or from `streaming`,
   * which a delivery that never settled left behind. Null for a reply that
   * is settled (stopped before it started, among them) or gone: it is never
   * written again.
   */
  async claim(
    workspaceId: string,
    messageId: string
  ): Promise<MessageRow | null> {
    const [row] = await this.db
      .update(messages)
      .set({ state: "streaming" })
      .where(
        and(
          eq(messages.id, messageId),
          eq(messages.workspaceId, workspaceId),
          eq(messages.role, "assistant"),
          inArray(messages.state, IN_FLIGHT)
        )
      )
      .returning()
    return row ?? null
  }

  /**
   * Whether the reply is still `streaming`, its row held shared for the rest
   * of the transaction: the worker's check before it appends stream events.
   * A settlement waits for the append to commit and then removes what it
   * wrote; an append after a settlement finds this false and writes nothing,
   * so a settled reply never gains an event.
   */
  async holdStreaming(
    workspaceId: string,
    messageId: string
  ): Promise<boolean> {
    const [row] = await this.db
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(
          eq(messages.id, messageId),
          eq(messages.workspaceId, workspaceId),
          eq(messages.state, "streaming")
        )
      )
      .limit(1)
      .for("share")
    return row !== undefined
  }

  /**
   * A streaming reply whose stop has gone unanswered for `graceMs`, on the
   * database's clock, its row held for the rest of the transaction; null
   * for any other. No worker is writing it — one reads a stop within a
   * second — so whoever asks next settles it (`MessagesService`).
   */
  async lockUnansweredStop(
    workspaceId: string,
    messageId: string,
    graceMs: number
  ): Promise<MessageRow | null> {
    const [row] = await this.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.id, messageId),
          eq(messages.workspaceId, workspaceId),
          eq(messages.state, "streaming"),
          sql`${messages.cancelRequestedAt} <= now() - make_interval(secs => ${graceMs / 1000})`
        )
      )
      .limit(1)
      .for("update")
    return row ?? null
  }

  /**
   * A page of the Workspace's replies that have been `queued` or `streaming`
   * for longer than `staleAfterMs`, on the database's clock: what the sweep
   * of replies nobody is writing looks at (`StuckRepliesService`). In id
   * order — an id is a UUIDv7, so oldest first — past `page.after`, so the
   * sweep reaches every one however many it leaves alone. Ids only: age
   * alone does not say a reply is dead.
   */
  async listStaleInFlight(
    workspaceId: string,
    staleAfterMs: number,
    page: { after: string | null; take: number }
  ): Promise<string[]> {
    const rows = await this.db
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(
          eq(messages.workspaceId, workspaceId),
          inArray(messages.state, IN_FLIGHT),
          staleSince(staleAfterMs),
          page.after === null ? undefined : gt(messages.id, page.after)
        )
      )
      .orderBy(messages.id)
      .limit(page.take)
    return rows.map((row) => row.id)
  }

  /**
   * A reply still in flight and still older than `staleAfterMs`, its row
   * held for the rest of the transaction; null for any other. The sweep's
   * check before it settles one: a worker's next write waits for the
   * settlement and then finds the reply settled (`holdStreaming`, `claim`).
   */
  async lockStaleInFlight(
    workspaceId: string,
    messageId: string,
    staleAfterMs: number
  ): Promise<MessageRow | null> {
    const [row] = await this.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.id, messageId),
          eq(messages.workspaceId, workspaceId),
          inArray(messages.state, IN_FLIGHT),
          staleSince(staleAfterMs)
        )
      )
      .limit(1)
      .for("update")
    return row ?? null
  }

  /** Whether a Member has asked for this streaming reply to stop. */
  async cancelRequested(
    workspaceId: string,
    messageId: string
  ): Promise<boolean> {
    const [row] = await this.db
      .select({ at: messages.cancelRequestedAt })
      .from(messages)
      .where(
        and(eq(messages.id, messageId), eq(messages.workspaceId, workspaceId))
      )
      .limit(1)
    return row?.at != null
  }

  /**
   * Settles a streaming reply, once: its parts, its usage and how it ended.
   * Null when it is no longer streaming — another delivery settled it first
   * — so a second settlement changes nothing.
   */
  async settle(
    workspaceId: string,
    messageId: string,
    outcome: ReplyOutcome
  ): Promise<MessageRow | null> {
    const [row] = await this.db
      .update(messages)
      .set({
        state: outcome.state,
        parts: outcome.parts,
        failure: outcome.failure,
        inputTokens: outcome.inputTokens,
        outputTokens: outcome.outputTokens,
        completedAt: sql`now()`,
      })
      .where(
        and(
          eq(messages.id, messageId),
          eq(messages.workspaceId, workspaceId),
          eq(messages.state, "streaming")
        )
      )
      .returning()
    return row ?? null
  }

  /**
   * Settles a reply no worker has claimed, from `queued` only: `cancelled`
   * by a Member's stop, or `failed` with the sentence its reader sees when
   * its job never reached the queue. Null when it had already left `queued`
   * — a worker that claimed it first keeps it.
   */
  async settleQueued(
    workspaceId: string,
    messageId: string,
    state: "cancelled" | "failed",
    failure: string | null
  ): Promise<MessageRow | null> {
    const [row] = await this.db
      .update(messages)
      .set({ state, failure, completedAt: sql`now()` })
      .where(
        and(
          eq(messages.id, messageId),
          eq(messages.workspaceId, workspaceId),
          eq(messages.state, "queued")
        )
      )
      .returning()
    return row ?? null
  }

  /**
   * Asks a streaming reply's worker to stop: it reads the mark within about
   * a second. Null when the reply is not streaming.
   */
  async requestCancel(
    workspaceId: string,
    messageId: string
  ): Promise<MessageRow | null> {
    const [row] = await this.db
      .update(messages)
      .set({
        cancelRequestedAt: sql`coalesce(${messages.cancelRequestedAt}, now())`,
      })
      .where(
        and(
          eq(messages.id, messageId),
          eq(messages.workspaceId, workspaceId),
          eq(messages.state, "streaming")
        )
      )
      .returning()
    return row ?? null
  }

  /** Marks a failed or stopped reply replaced: it leaves the transcript. */
  async supersede(workspaceId: string, messageId: string): Promise<void> {
    await this.db
      .update(messages)
      .set({ supersededAt: sql`now()` })
      .where(
        and(eq(messages.id, messageId), eq(messages.workspaceId, workspaceId))
      )
  }

  /**
   * What a conversation's deletion does to its messages (scope 11): the
   * replies are stripped to their usage — no parts, no failure, no
   * conversation — because their rows are the month's count, and the
   * Members' messages are deleted. The replies first: each points at the
   * message it answers.
   */
  async detachFromConversation(
    workspaceId: string,
    conversationId: string
  ): Promise<void> {
    await this.db
      .update(messages)
      .set({
        parts: [],
        failure: null,
        replyTo: null,
        conversationId: null,
      })
      .where(
        and(
          eq(messages.workspaceId, workspaceId),
          eq(messages.conversationId, conversationId),
          eq(messages.role, "assistant")
        )
      )
    await this.db
      .delete(messages)
      .where(
        and(
          eq(messages.workspaceId, workspaceId),
          eq(messages.conversationId, conversationId)
        )
      )
  }
}
