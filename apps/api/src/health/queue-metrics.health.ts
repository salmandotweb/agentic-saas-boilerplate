import { Injectable } from "@nestjs/common"
import { sql } from "drizzle-orm"

import { type Database, InjectDatabase } from "../database/index.js"
import { queueConfig } from "../queue/queue.config.js"
import { QUEUE_NAMES, type QueueName } from "../queue/queue.constants.js"

import { withinCheckBudget } from "./check-budget.js"

/** Queue pressure is useful to operators, but never makes readiness fail. */
@Injectable()
export class QueueMetricsHealthIndicator {
  constructor(@InjectDatabase() private readonly db: Database) {}

  async isHealthy() {
    let counters: Map<string, { depth: number; oldest: string }> | undefined
    try {
      // Queue.getJobs returns processing order, not timestamp order; priorities
      // and LIFO must not hide an older waiting job. This fixed infrastructure
      // query never reads job payloads or tenant tables (architecture 02).
      const { rows } = await withinCheckBudget(
        this.db.execute<{
          queue: string
          depth: number
          oldest: string
        }>(sql`select queue, count(*)::integer as depth, min(added_at_ms)::text as oldest
        from ${sql.identifier(queueConfig.schema)}.job
        where state = 'waiting' and queue = any(${sql.param([...QUEUE_NAMES])}::text[])
        group by queue`)
      )
      counters = new Map(rows.map((row) => [row.queue, row]))
    } catch {
      // Null means unavailable, never an invented zero during an outage.
    }
    const metrics = QUEUE_NAMES.map((name) => {
      const row = counters?.get(name)
      return {
        name,
        depth: counters ? (row?.depth ?? 0) : null,
        lag: counters
          ? row
            ? Math.max(0, Date.now() - Number(row.oldest))
            : 0
          : null,
      }
    })
    return {
      depth: {
        status: "up" as const,
        ...(Object.fromEntries(metrics.map((m) => [m.name, m.depth])) as Record<
          QueueName,
          number | null
        >),
      },
      lag: {
        status: "up" as const,
        ...(Object.fromEntries(metrics.map((m) => [m.name, m.lag])) as Record<
          QueueName,
          number | null
        >),
      },
    }
  }
}
