import { Injectable } from "@nestjs/common"
import {
  and,
  eq,
  getTableColumns,
  gte,
  inArray,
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
  type AiGenerationRow,
  aiGenerations,
  type NewAiGenerationRow,
} from "../../database/schema/index.js"
import type { GenerationOutcome } from "./core/generation.js"

export type { AiGenerationRow }

/**
 * The first instant of the current calendar month in UTC, on the database's
 * clock. `now()` is the transaction's start, which a new row's `created_at`
 * defaults to, so a create counts the month its own row is stamped in — even
 * one that waited past midnight for the Workspace's row — and neither the
 * application's clock nor the session's time zone moves the boundary.
 */
function thisMonthStartUtc(): SQL {
  return sql`date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'`
}

/**
 * Every query the AI generations make, in the tenant scope's transaction
 * (`tenantDb()`, architecture 03 § Repositories): the request's for a create
 * or a read, and the worker's two short ones for a job — the claim and the
 * settlement, with the provider call between them outside any scope. Each
 * statement names the Workspace as well as the id: row-level security is the
 * floor, the predicate is the index.
 */
@Injectable()
export class AiGenerationsRepository {
  private get db(): TenantDb {
    return tenantDb()
  }

  async insert(values: NewAiGenerationRow): Promise<AiGenerationRow> {
    const [row] = await this.db.insert(aiGenerations).values(values).returning()
    if (!row) throw new Error("Insert into ai_generations returned no row")
    return row
  }

  async findInWorkspace(
    workspaceId: string,
    generationId: string
  ): Promise<AiGenerationRow | null> {
    const [row] = await this.db
      .select()
      .from(aiGenerations)
      .where(
        and(
          eq(aiGenerations.id, generationId),
          eq(aiGenerations.workspaceId, workspaceId)
        )
      )
      .limit(1)
    return row ?? null
  }

  /** Newest first, the id last: one keyset page, as the index orders them. */
  async listForWorkspace(
    workspaceId: string,
    page: Keyset
  ): Promise<Keyed<AiGenerationRow>[]> {
    const order = [aiGenerations.createdAt, aiGenerations.id]
    return this.db
      .select({
        ...getTableColumns(aiGenerations),
        cursorAt: keysetTimestamp(aiGenerations.createdAt),
      })
      .from(aiGenerations)
      .where(
        and(
          eq(aiGenerations.workspaceId, workspaceId),
          keysetAfter(order, page.after, "desc")
        )
      )
      .orderBy(...keysetOrder(order, "desc"))
      .limit(page.take)
  }

  /**
   * The generations started this calendar month, UTC, whatever became of
   * them — failed ones included, and one whose job was lost before a worker
   * saw it: the count `generationsPerMonth` limits (scope 06), read from the
   * same index as the list, from the month's start on the database's clock
   * (`thisMonthStartUtc`).
   */
  async countStartedThisMonth(workspaceId: string): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(aiGenerations)
      .where(
        and(
          eq(aiGenerations.workspaceId, workspaceId),
          gte(aiGenerations.createdAt, thisMonthStartUtc())
        )
      )
    return row?.count ?? 0
  }

  /**
   * The worker's claim: `running`, from `queued` — or from `running`, which a
   * delivery that never settled left behind (a retried attempt, a worker that
   * died mid-call). Null for a generation that is settled, or gone: it is
   * never run again.
   */
  async claim(
    workspaceId: string,
    generationId: string
  ): Promise<AiGenerationRow | null> {
    const [row] = await this.db
      .update(aiGenerations)
      .set({ state: "running" })
      .where(
        and(
          eq(aiGenerations.id, generationId),
          eq(aiGenerations.workspaceId, workspaceId),
          inArray(aiGenerations.state, ["queued", "running"])
        )
      )
      .returning()
    return row ?? null
  }

  /**
   * Settles a running generation, once: `succeeded` with its answer and
   * usage, or `failed` with the sentence its reader sees. Null when it is no
   * longer running — another delivery settled it first — so a second
   * settlement changes nothing.
   */
  async settle(
    workspaceId: string,
    generationId: string,
    outcome: GenerationOutcome
  ): Promise<AiGenerationRow | null> {
    const [row] = await this.db
      .update(aiGenerations)
      .set({
        state: outcome.state,
        output: outcome.state === "succeeded" ? outcome.output : null,
        failure: outcome.state === "failed" ? outcome.failure : null,
        inputTokens: outcome.inputTokens,
        outputTokens: outcome.outputTokens,
        completedAt: sql`now()`,
      })
      .where(
        and(
          eq(aiGenerations.id, generationId),
          eq(aiGenerations.workspaceId, workspaceId),
          eq(aiGenerations.state, "running")
        )
      )
      .returning()
    return row ?? null
  }

  /**
   * Fails a generation whose job never reached the queue, with the sentence
   * its reader sees: from `queued` only, so a worker that did receive the
   * job and claimed it first keeps it, and a second call changes nothing.
   * Null when it had already left `queued`.
   */
  async failUnstarted(
    workspaceId: string,
    generationId: string,
    failure: string
  ): Promise<AiGenerationRow | null> {
    const [row] = await this.db
      .update(aiGenerations)
      .set({ state: "failed", failure, completedAt: sql`now()` })
      .where(
        and(
          eq(aiGenerations.id, generationId),
          eq(aiGenerations.workspaceId, workspaceId),
          eq(aiGenerations.state, "queued")
        )
      )
      .returning()
    return row ?? null
  }
}
