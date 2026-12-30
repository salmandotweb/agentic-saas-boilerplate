import { Injectable } from "@nestjs/common"
import { and, eq, getTableColumns, isNull, sql } from "drizzle-orm"
import {
  type Keyset,
  keysetAfter,
  keysetOrder,
  keysetTimestamp,
} from "../../database/keyset.js"
import { tenantDb } from "../../common/tenant/tenant.storage.js"
import {
  serviceTokens,
  type NewServiceTokenRow,
} from "../../database/schema/service-tokens.js"

@Injectable()
export class ServiceTokensRepository {
  list(workspaceId: string, page: Keyset) {
    const order = [serviceTokens.createdAt, serviceTokens.id]
    return tenantDb()
      .select({
        ...getTableColumns(serviceTokens),
        cursorAt: keysetTimestamp(serviceTokens.createdAt),
      })
      .from(serviceTokens)
      .where(
        and(
          eq(serviceTokens.workspaceId, workspaceId),
          keysetAfter(order, page.after, "desc")
        )
      )
      .orderBy(...keysetOrder(order, "desc"))
      .limit(page.take)
  }
  async insert(values: NewServiceTokenRow) {
    const [row] = await tenantDb()
      .insert(serviceTokens)
      .values(values)
      .returning()
    if (!row) throw new Error("Service token insert returned no row")
    return row
  }
  async authenticate(workspaceId: string, secretHash: string) {
    const [row] = await tenantDb()
      .update(serviceTokens)
      .set({ lastUsedAt: new Date() })
      .where(
        and(
          eq(serviceTokens.workspaceId, workspaceId),
          eq(serviceTokens.secretHash, secretHash),
          isNull(serviceTokens.revokedAt),
          sql`${serviceTokens.expiresAt} > now()`
        )
      )
      .returning()
    return row ?? null
  }
  async revoke(workspaceId: string, tokenId: string, userId: string) {
    const [row] = await tenantDb()
      .update(serviceTokens)
      .set({ revokedAt: new Date(), revokedBy: userId })
      .where(
        and(
          eq(serviceTokens.workspaceId, workspaceId),
          eq(serviceTokens.id, tokenId),
          isNull(serviceTokens.revokedAt)
        )
      )
      .returning({ id: serviceTokens.id })
    return Boolean(row)
  }
}
