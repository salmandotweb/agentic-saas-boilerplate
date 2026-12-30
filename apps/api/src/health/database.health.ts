import { Injectable } from "@nestjs/common"
import { HealthIndicatorService } from "@nestjs/terminus"
import { sql } from "drizzle-orm"

import { type Database, InjectDatabase } from "../database/index.js"

import { withinCheckBudget } from "./check-budget.js"

/**
 * One round trip to PostgreSQL: enough to prove the pool can hand out a
 * connection. Down when it fails or takes longer than
 * `healthConfig.checkTimeoutMs`.
 */
@Injectable()
export class DatabaseHealthIndicator {
  constructor(
    private readonly healthIndicatorService: HealthIndicatorService,
    @InjectDatabase() private readonly db: Database
  ) {}

  async isHealthy(key = "database") {
    const indicator = this.healthIndicatorService.check(key)
    try {
      await withinCheckBudget(this.db.execute(sql`select 1`))
      return indicator.up()
    } catch {
      // Never the driver's message: it can carry the connection string.
      return indicator.down({
        message: "The database did not answer the readiness check.",
      })
    }
  }
}
