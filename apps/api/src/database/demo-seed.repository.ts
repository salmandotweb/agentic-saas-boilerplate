import { Injectable } from "@nestjs/common"
import { eq, sql } from "drizzle-orm"

import { tenantDb } from "../common/tenant/tenant.storage.js"

import { demoSeedConfig as fixture } from "./demo-seed.config.js"
import { members, userPreferences, users, workspaces } from "./schema/index.js"

/**
 * The demo's own writes, each inside the demo Workspace's tenant scope, so
 * row-level security admits them as it would a request's. Only the
 * explicitly invoked seed imports this.
 */
@Injectable()
export class DemoSeedRepository {
  /** Two runs at once take turns: the second finds the first's Workspace. */
  async lock(): Promise<void> {
    await tenantDb().execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${fixture.marker}, 0))`
    )
  }

  /**
   * Whether the demo exists already. A Workspace with the demo's id that is
   * not the demo is someone's data: the seed stops rather than touch it.
   */
  async exists(): Promise<boolean> {
    const [workspace] = await tenantDb()
      .select({ slug: workspaces.slug })
      .from(workspaces)
      .where(eq(workspaces.id, fixture.workspaceId))
    if (!workspace) return false
    if (workspace.slug !== fixture.workspaceSlug) {
      throw new Error(
        "The demo's workspace id is in use by another workspace; nothing was changed."
      )
    }
    return true
  }

  async createPeople(passwordHash: string): Promise<void> {
    const verifiedAt = new Date()
    await tenantDb()
      .insert(users)
      .values(
        fixture.people.map(({ id, email, name }) => ({
          id,
          email,
          name,
          passwordHash,
          emailVerifiedAt: verifiedAt,
        }))
      )
  }

  async createWorkspace(): Promise<void> {
    const [owner] = fixture.people
    await tenantDb().insert(workspaces).values({
      id: fixture.workspaceId,
      name: fixture.workspaceName,
      slug: fixture.workspaceSlug,
      plan: fixture.plan,
      ownerId: owner.id,
    })
    await tenantDb()
      .insert(members)
      .values(
        fixture.people.map(({ id, role }) => ({
          workspaceId: fixture.workspaceId,
          userId: id,
          role,
        }))
      )
  }

  /** Each demo account opens on the demo Workspace. */
  async rememberWorkspace(): Promise<void> {
    await tenantDb()
      .insert(userPreferences)
      .values(
        fixture.people.map(({ id }) => ({
          userId: id,
          lastWorkspaceId: fixture.workspaceId,
        }))
      )
      .onConflictDoUpdate({
        target: userPreferences.userId,
        set: { lastWorkspaceId: fixture.workspaceId },
      })
  }
}
