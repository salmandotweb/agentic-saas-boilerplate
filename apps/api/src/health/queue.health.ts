import { InjectQueue } from "@nestjs/bullmq"
import { Injectable } from "@nestjs/common"
import { HealthIndicatorService } from "@nestjs/terminus"
import type { Queue } from "bullmq"

import { withinCheckBudget } from "./check-budget.js"
import { healthConfig } from "./health.config.js"

/**
 * Reachability of the BullMQ backend, plus the counts an operator wants on
 * the page anyway. Down when the backend refuses or takes longer than
 * `healthConfig.checkTimeoutMs`. Whether a worker is attached is reported
 * but, by default, does not fail the check — see
 * `healthConfig.requireWorker`.
 */
@Injectable()
export class QueueHealthIndicator {
  constructor(
    private readonly healthIndicatorService: HealthIndicatorService,
    @InjectQueue(healthConfig.probeQueue) private readonly queue: Queue
  ) {}

  async isHealthy(key = "queue") {
    const indicator = this.healthIndicatorService.check(key)
    try {
      const [counts, workers] = await withinCheckBudget(
        Promise.all([
          this.queue.getJobCounts(
            "waiting",
            "active",
            "delayed",
            "failed",
            "prioritized"
          ),
          this.queue.getWorkersCount(),
        ])
      )
      const reason =
        healthConfig.requireWorker && workers === 0 ? "no_worker" : null
      const details = {
        queue: healthConfig.probeQueue,
        ...counts,
        workers,
        reason,
      }
      return reason ? indicator.down(details) : indicator.up(details)
    } catch {
      return indicator.down({
        message: "The queue backend did not answer the readiness check.",
      })
    }
  }
}
