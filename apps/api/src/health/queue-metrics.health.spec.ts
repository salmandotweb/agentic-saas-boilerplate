import type { Database } from "../database/database.types.js"
import { QUEUE_NAMES } from "../queue/queue.constants.js"

import { QueueMetricsHealthIndicator } from "./queue-metrics.health.js"

function database(rows: unknown[]): Database {
  return {
    execute: vi.fn().mockResolvedValue({ rows }),
  } as unknown as Database
}

it("reports queue depth and oldest waiting timestamp without failing readiness", async () => {
  vi.spyOn(Date, "now").mockReturnValue(10_000)
  try {
    const result = await new QueueMetricsHealthIndicator(
      database([{ queue: "mail", depth: 202, oldest: "2000" }])
    ).isHealthy()
    expect(result.depth).toMatchObject({ status: "up", mail: 202 })
    expect(result.lag).toMatchObject({ status: "up", mail: 8_000 })
    for (const name of QUEUE_NAMES) {
      expect(result.depth).toHaveProperty(name)
      expect(result.lag).toHaveProperty(name)
    }
  } finally {
    vi.restoreAllMocks()
  }
})

it("reports a queue with nothing waiting as zero, not as unavailable", async () => {
  const result = await new QueueMetricsHealthIndicator(database([])).isHealthy()
  for (const name of QUEUE_NAMES) {
    expect(result.depth[name], name).toBe(0)
    expect(result.lag[name], name).toBe(0)
  }
})

it("reports unavailable counters as null without making readiness fail", async () => {
  const db = {
    execute: vi.fn().mockRejectedValue(new Error("private connection detail")),
  } as unknown as Database
  const result = await new QueueMetricsHealthIndicator(db).isHealthy()
  expect(result.depth).toMatchObject({ status: "up", mail: null })
  expect(result.lag).toMatchObject({ status: "up", mail: null })
  expect(JSON.stringify(result)).not.toContain("private connection detail")
})
