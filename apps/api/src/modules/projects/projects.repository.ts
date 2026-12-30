import { Injectable } from "@nestjs/common"
import {
  and,
  desc,
  eq,
  getTableColumns,
  ilike,
  isNotNull,
  isNull,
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
  type NewProjectRow,
  projects,
  type ProjectRow,
} from "../../database/schema/index.js"

/**
 * Every query the projects module makes, in the tenant scope's transaction
 * (`tenantDb()`, architecture 03 § Repositories). Each is scoped by
 * `workspace_id` as well as by id: row-level security is the floor, the
 * explicit predicate is the index, and a stale id reads as `404`, never as
 * another Workspace's row.
 */
@Injectable()
export class ProjectsRepository {
  private get db(): TenantDb {
    return tenantDb()
  }

  /** Newest first, the id last: one keyset page. */
  async listForWorkspace(
    workspaceId: string,
    includeArchived: boolean,
    page: Keyset
  ): Promise<Keyed<ProjectRow>[]> {
    const order = [projects.createdAt, projects.id]
    return this.db
      .select({
        ...getTableColumns(projects),
        cursorAt: keysetTimestamp(projects.createdAt),
      })
      .from(projects)
      .where(
        and(
          eq(projects.workspaceId, workspaceId),
          includeArchived ? undefined : isNull(projects.archivedAt),
          keysetAfter(order, page.after, "desc")
        )
      )
      .orderBy(...keysetOrder(order, "desc"))
      .limit(page.take)
  }

  /**
   * Projects by part of their name and by state, newest first: what chat's
   * `list_projects` tool reads (scope 11). `query` is matched as text, its
   * wildcard characters escaped.
   */
  async searchInWorkspace(
    workspaceId: string,
    filter: {
      query?: string | undefined
      state: "active" | "archived" | "all"
      take: number
    }
  ): Promise<ProjectRow[]> {
    const pattern = filter.query
      ? `%${filter.query.replace(/[\\%_]/g, (character) => `\\${character}`)}%`
      : undefined
    return this.db
      .select()
      .from(projects)
      .where(
        and(
          eq(projects.workspaceId, workspaceId),
          filter.state === "active"
            ? isNull(projects.archivedAt)
            : filter.state === "archived"
              ? isNotNull(projects.archivedAt)
              : undefined,
          pattern === undefined ? undefined : ilike(projects.name, pattern)
        )
      )
      .orderBy(desc(projects.createdAt), desc(projects.id))
      .limit(filter.take)
  }

  async findInWorkspace(
    workspaceId: string,
    projectId: string
  ): Promise<ProjectRow | null> {
    const [row] = await this.db
      .select()
      .from(projects)
      .where(
        and(eq(projects.id, projectId), eq(projects.workspaceId, workspaceId))
      )
      .limit(1)
    return row ?? null
  }

  /** Active Projects (`archived_at` null), the count `projects` limits. */
  async countActive(workspaceId: string): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(projects)
      .where(
        and(eq(projects.workspaceId, workspaceId), isNull(projects.archivedAt))
      )
    return row?.count ?? 0
  }

  /** The Project, locked `FOR UPDATE` for the rest of the transaction. */
  async lockInWorkspace(
    workspaceId: string,
    projectId: string
  ): Promise<ProjectRow | null> {
    const [row] = await this.db
      .select()
      .from(projects)
      .where(
        and(eq(projects.id, projectId), eq(projects.workspaceId, workspaceId))
      )
      .limit(1)
      .for("update")
    return row ?? null
  }

  /**
   * The Project, held `FOR SHARE` for the rest of the transaction: an
   * archive (or any other update of the row) waits for the holder to commit,
   * and the holder reads the row as the last committed update left it.
   */
  async holdInWorkspace(
    workspaceId: string,
    projectId: string
  ): Promise<ProjectRow | null> {
    const [row] = await this.db
      .select()
      .from(projects)
      .where(
        and(eq(projects.id, projectId), eq(projects.workspaceId, workspaceId))
      )
      .limit(1)
      .for("share")
    return row ?? null
  }

  async takenSlugs(workspaceId: string): Promise<Set<string>> {
    const rows = await this.db
      .select({ slug: projects.slug })
      .from(projects)
      .where(eq(projects.workspaceId, workspaceId))
    return new Set(rows.map((row) => row.slug))
  }

  async insert(values: NewProjectRow): Promise<ProjectRow> {
    const [project] = await this.db.insert(projects).values(values).returning()
    if (!project) throw new Error("Insert into projects returned no row")
    return project
  }

  async update(
    workspaceId: string,
    projectId: string,
    patch: Partial<Pick<NewProjectRow, "name" | "slug" | "description">>
  ): Promise<ProjectRow | null> {
    const [row] = await this.db
      .update(projects)
      .set({ ...patch, updatedAt: new Date() })
      .where(
        and(eq(projects.id, projectId), eq(projects.workspaceId, workspaceId))
      )
      .returning()
    return row ?? null
  }

  /**
   * Archives or restores, only when that moves the Project: the row back
   * when it did, null when it was already there. So a repeated archive keeps
   * its first `archived_at` and writes no second `project.archived`.
   */
  async setArchived(
    workspaceId: string,
    projectId: string,
    archived: boolean
  ): Promise<ProjectRow | null> {
    const now = new Date()
    const [row] = await this.db
      .update(projects)
      .set({ archivedAt: archived ? now : null, updatedAt: now })
      .where(
        and(
          eq(projects.id, projectId),
          eq(projects.workspaceId, workspaceId),
          archived
            ? isNull(projects.archivedAt)
            : isNotNull(projects.archivedAt)
        )
      )
      .returning()
    return row ?? null
  }

  /** Deletes the Project and returns it — null for an id that was not there. */
  async delete(
    workspaceId: string,
    projectId: string
  ): Promise<ProjectRow | null> {
    const [row] = await this.db
      .delete(projects)
      .where(
        and(eq(projects.id, projectId), eq(projects.workspaceId, workspaceId))
      )
      .returning()
    return row ?? null
  }
}
