import { JOBS } from "@acme/shared/constants/queues"

import { apiConfig } from "../../common/api.config.js"
import { queueConfig } from "../../queue/queue.config.js"
import { QUEUES } from "../../queue/queue.constants.js"
import { authConfig } from "../auth/auth.config.js"
import { chatConfig } from "../chat/chat.config.js"
import {
  MAINTENANCE_SCHEDULES,
  type MaintenanceQueue,
  MaintenanceSchedules,
} from "./maintenance.schedules.js"

/**
 * The schedules the worker registers at boot: one Job Scheduler per
 * scheduled job, under the job's name, at its feature's cadence.
 * `test/maintenance.e2e-spec.ts` registers them with BullMQ itself.
 */
describe("MaintenanceSchedules", () => {
  it("schedules every job the maintenance processor knows, and nothing else", () => {
    expect(MAINTENANCE_SCHEDULES.map(({ job }) => job).toSorted()).toEqual(
      [
        JOBS.PRUNE_AUTH_RECORDS,
        JOBS.PRUNE_IDEMPOTENCY_KEYS,
        JOBS.SWEEP_STUCK_REPLIES,
      ].toSorted()
    )
  })

  it("upserts one scheduler per job at boot, under its name, with its cadence and the queue's job options", async () => {
    const upsertJobScheduler = vi.fn(async () => undefined)
    const schedules = new MaintenanceSchedules({
      upsertJobScheduler,
    } as unknown as MaintenanceQueue)

    await schedules.onApplicationBootstrap()

    const opts = queueConfig.jobOptions[QUEUES.MAINTENANCE]
    expect(upsertJobScheduler.mock.calls).toEqual([
      [
        JOBS.SWEEP_STUCK_REPLIES,
        { every: chatConfig.sweep.everyMs },
        { name: JOBS.SWEEP_STUCK_REPLIES, data: {}, opts },
      ],
      [
        JOBS.PRUNE_IDEMPOTENCY_KEYS,
        { every: apiConfig.idempotencyPrune.everyMs },
        { name: JOBS.PRUNE_IDEMPOTENCY_KEYS, data: {}, opts },
      ],
      [
        JOBS.PRUNE_AUTH_RECORDS,
        { every: authConfig.prune.everyMs },
        { name: JOBS.PRUNE_AUTH_RECORDS, data: {}, opts },
      ],
    ])
  })

  it("fails the boot when a schedule cannot be registered", async () => {
    const schedules = new MaintenanceSchedules({
      upsertJobScheduler: vi.fn(async () => {
        throw new Error("connection refused")
      }),
    } as unknown as MaintenanceQueue)

    await expect(schedules.onApplicationBootstrap()).rejects.toThrow(
      "connection refused"
    )
  })

  it("keeps a failed run for a day and a finished one for an hour, by age alone, and never retries one", () => {
    expect(queueConfig.jobOptions[QUEUES.MAINTENANCE]).toEqual({
      attempts: 1,
      removeOnComplete: { age: 60 * 60 },
      removeOnFail: { age: 24 * 60 * 60 },
    })
  })
})
