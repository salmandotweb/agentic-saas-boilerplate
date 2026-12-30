import { randomUUID } from "node:crypto"
import { drizzle } from "drizzle-orm/node-postgres"
import { sql } from "drizzle-orm"
import { Pool } from "pg"
import * as schema from "../src/database/schema/index.js"
import { QueueMetricsHealthIndicator } from "../src/health/queue-metrics.health.js"
import { fixtureDatabase } from "./setup/fixture-database.js"

it("measures the oldest waiting timestamp across priorities and LIFO without counting delayed jobs", async () => {
  const db = fixtureDatabase()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 })
  const runtime = drizzle({ client: pool, schema, casing: "snake_case" })
  const indicator = new QueueMetricsHealthIndicator(runtime)
  const baseline = await indicator.isHealthy()
  const now = Date.now()
  const oldest = now - 2 * 60 * 60 * 1000
  const ids = Array.from({ length: 4 }, () => `queue-metric-${randomUUID()}`)
  try {
    await db.execute(sql`
      insert into bullmq.job (queue, id, seq, name, state, priority, added_at_ms) values
      ('mail', ${ids[0]}, nextval('bullmq.job_seq'), 'fixture', 'waiting', 0, ${now}),
      ('mail', ${ids[1]}, nextval('bullmq.job_seq'), 'fixture', 'waiting', 20, ${oldest}),
      ('mail', ${ids[2]}, -nextval('bullmq.job_seq'), 'fixture', 'waiting', 1, ${now - 1000}),
      ('mail', ${ids[3]}, nextval('bullmq.job_seq'), 'fixture', 'delayed', 0, ${oldest - 10000})`)
    const metrics = await indicator.isHealthy()
    expect(metrics.depth.mail).toBe(Number(baseline.depth.mail) + 3)
    expect(metrics.lag.mail).toBeGreaterThanOrEqual(now - oldest)
    expect(metrics.lag.mail).toBeLessThan(now - oldest + 5000)
  } finally {
    await db.execute(
      sql`delete from bullmq.job where queue = 'mail' and id = any(${sql.param(ids)}::text[])`
    )
    await pool.end()
  }
})
