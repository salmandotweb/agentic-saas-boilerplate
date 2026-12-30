import { Injectable } from "@nestjs/common"
import type { ThrottlerStorage } from "@nestjs/throttler"
import { sql } from "drizzle-orm"

import type { Database } from "../../database/database.types.js"
import { InjectDatabase } from "../../database/inject-database.decorator.js"
import { rateLimitBuckets } from "../../database/schema/index.js"
import { tenantDbIfAny } from "../tenant/tenant.storage.js"
import { rateLimitConfig } from "./rate-limit.config.js"

/** Architecture 02 root-pool exception: the guard runs before tenant scopes. */
@Injectable()
export class RateLimitStorageRepository implements ThrottlerStorage {
  private nextCleanupAt = 0

  constructor(@InjectDatabase() private readonly root: Database) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number
  ) {
    if (tenantDbIfAny())
      throw new Error("Rate limits must run before the tenant transaction.")
    if (
      !Number.isSafeInteger(ttl) ||
      ttl <= 0 ||
      !Number.isSafeInteger(limit) ||
      limit < 0 ||
      limit >= 2_147_483_647 ||
      blockDuration !== ttl
    ) {
      throw new RangeError(
        "Rate limits require a positive fixed window and a bounded integer limit."
      )
    }
    await this.cleanup()
    // One statement both admits and counts. ON CONFLICT serializes contenders
    // across processes; database time removes application-clock disagreements.
    // Blocked requests keep the original expiry and saturate at limit + 1.
    const result = await this.root.execute<{
      totalHits: number
      timeToExpire: number
    }>(sql`
      insert into ${rateLimitBuckets} ("key", "total_hits", "expires_at")
      values (${key}, 1, statement_timestamp() + ${ttl} * interval '1 millisecond')
      on conflict ("key") do update set
        "total_hits" = case when ${rateLimitBuckets.expiresAt} <= statement_timestamp()
          then 1 else least(${rateLimitBuckets.totalHits} + 1, ${limit + 1}) end,
        "expires_at" = case when ${rateLimitBuckets.expiresAt} <= statement_timestamp()
          then statement_timestamp() + ${ttl} * interval '1 millisecond'
          else ${rateLimitBuckets.expiresAt} end
      returning "total_hits" as "totalHits",
        greatest(1, ceil(extract(epoch from ("expires_at" - statement_timestamp()))))::integer as "timeToExpire"
    `)
    const row = result.rows[0]
    if (!row) throw new Error("Rate limit counter was not returned.")
    const isBlocked = row.totalHits > limit
    return {
      ...row,
      isBlocked,
      timeToBlockExpire: isBlocked ? row.timeToExpire : 0,
    }
  }

  private async cleanup(): Promise<void> {
    const now = Date.now()
    if (now < this.nextCleanupAt) return
    this.nextCleanupAt = now + rateLimitConfig.cleanupIntervalMs
    // Bounded and replica-safe; never holds a live bucket while cleaning up.
    await this.root.execute(sql`
      with expired as (
        select "key" from ${rateLimitBuckets}
        where ${rateLimitBuckets.expiresAt} <= statement_timestamp()
        order by ${rateLimitBuckets.expiresAt}
        limit ${rateLimitConfig.cleanupBatchSize}
        for update skip locked
      )
      delete from ${rateLimitBuckets} using expired
      where ${rateLimitBuckets.key} = expired."key"
    `)
  }
}
