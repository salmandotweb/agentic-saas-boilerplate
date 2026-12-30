import { Injectable } from "@nestjs/common"
import { sql } from "drizzle-orm"

import type { Database } from "../../database/database.types.js"
import { InjectDatabase } from "../../database/inject-database.decorator.js"

/** One page of a lookup: the ids past `after`, at most `take` of them. */
export interface WorkspacePage {
  /** The last Workspace id of the page before; null for the first. */
  after: string | null
  take: number
}

/**
 * Which Workspaces a scheduled clean-up has work in, on the root pool — a
 * root-pool exception of architecture 02 § Invariants (`ROOT_POOL_EXCEPTIONS`
 * in `eslint.config.js`, `EXCEPTIONS` in `repositories.spec.ts`): a clean-up
 * works in one Workspace's scope at a time, and no scope can say which
 * Workspaces to open.
 *
 * It reads no table. Each method calls one fixed security-definer lookup in
 * `acme_private`, which answers Workspace ids and nothing else — never a
 * reply, a key or a stored answer — a bounded page at a time, in id order.
 * Everything a clean-up then reads or changes, it does inside that
 * Workspace's own scope, under row-level security (`MaintenanceProcessor`).
 */
@Injectable()
export class MaintenanceRepository {
  constructor(@InjectDatabase() private readonly root: Database) {}

  /**
   * The Workspaces holding a reply that has been `queued` or `streaming` for
   * longer than `staleAfterMs`, on the database's clock
   * (`acme_private.workspaces_with_stale_replies`).
   */
  async workspacesWithStaleReplies(
    staleAfterMs: number,
    page: WorkspacePage
  ): Promise<string[]> {
    const { rows } = await this.root.execute<{ id: string }>(
      sql`select id from acme_private.workspaces_with_stale_replies(${staleAfterMs}::integer, ${page.after}::uuid, ${page.take}::integer)`
    )
    return rows.map((row) => row.id)
  }

  /**
   * The Workspaces holding a stored `Idempotency-Key` answer that expired by
   * `now` (`acme_private.workspaces_with_expired_keys`).
   */
  async workspacesWithExpiredKeys(
    now: Date,
    page: WorkspacePage
  ): Promise<string[]> {
    const { rows } = await this.root.execute<{ id: string }>(
      sql`select id from acme_private.workspaces_with_expired_keys(${now.toISOString()}::timestamptz, ${page.after}::uuid, ${page.take}::integer)`
    )
    return rows.map((row) => row.id)
  }
}
