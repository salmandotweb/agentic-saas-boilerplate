import type { BillingEventsRepository } from "./billing-events.repository.js"
import {
  type BillingQueue,
  BillingWebhookService,
} from "./billing-webhook.service.js"
import type { DodoPaymentsClient } from "./dodo-payments.client.js"

/**
 * The webhook's enqueue (architecture 11, § The webhook), with the queue
 * stubbed at its boundary: an event is queued once, a redelivery of one
 * still unapplied puts a finished job back rather than adding it again —
 * which the PostgreSQL backend would ignore under the same id — and an
 * applied event queues nothing. `test/billing.e2e-spec.ts` runs the same on
 * the real queue.
 */

const EVENT = {
  id: "msg_1",
  type: "subscription.active",
  payload: { type: "subscription.active", data: { subscription_id: "sub_1" } },
}
const JOB_ID = "billing-event/msg_1"

function aJob(state: string) {
  const job = {
    state,
    getState: vi.fn(async () => job.state),
    retry: vi.fn(async () => {
      job.state = "waiting"
    }),
  }
  return job
}

function serviceWith({
  stored,
  pending = true,
  job = null,
}: {
  stored: boolean
  pending?: boolean
  job?: ReturnType<typeof aJob> | null
}) {
  const queue = {
    add: vi.fn(async () => ({ id: JOB_ID })),
    getJob: vi.fn(async () => job ?? undefined),
  }
  const events = {
    insert: vi.fn(async () => stored),
    findPending: vi.fn(async () => (pending ? { id: EVENT.id } : null)),
  }
  const dodo = { verifyWebhook: vi.fn(() => EVENT) }
  const service = new BillingWebhookService(
    dodo as unknown as DodoPaymentsClient,
    events as unknown as BillingEventsRepository,
    queue as unknown as BillingQueue
  )
  return { service, queue }
}

const receive = (service: BillingWebhookService) =>
  service.receive(Buffer.from("{}"), {})

describe("BillingWebhookService — queueing an event", () => {
  it("queues a new event under its own job id", async () => {
    const { service, queue } = serviceWith({ stored: true })
    await expect(receive(service)).resolves.toEqual({
      id: "msg_1",
      duplicate: false,
    })
    expect(queue.add).toHaveBeenCalledWith(
      "apply-billing-event",
      { eventId: "msg_1" },
      expect.objectContaining({ jobId: JOB_ID, attempts: 8 })
    )
  })

  it.each(["failed", "completed"])(
    "puts a %s job back, attempts renewed, when its event is redelivered unapplied",
    async (state) => {
      const job = aJob(state)
      const { service, queue } = serviceWith({ stored: false, job })
      await expect(receive(service)).resolves.toEqual({
        id: "msg_1",
        duplicate: true,
      })
      expect(job.retry).toHaveBeenCalledWith(state, {
        resetAttemptsMade: true,
        resetAttemptsStarted: true,
      })
      expect(queue.add).not.toHaveBeenCalled()
    }
  )

  it.each(["waiting", "delayed", "active"])(
    "leaves a %s job to run, adding nothing",
    async (state) => {
      const job = aJob(state)
      const { service, queue } = serviceWith({ stored: false, job })
      await receive(service)
      expect(job.retry).not.toHaveBeenCalled()
      expect(queue.add).not.toHaveBeenCalled()
    }
  )

  it("adds the job again when the queue no longer keeps it", async () => {
    const { service, queue } = serviceWith({ stored: false })
    await receive(service)
    expect(queue.add).toHaveBeenCalledOnce()
  })

  it("queues nothing for an event already applied", async () => {
    const { service, queue } = serviceWith({ stored: false, pending: false })
    await expect(receive(service)).resolves.toEqual({
      id: "msg_1",
      duplicate: true,
    })
    expect(queue.getJob).not.toHaveBeenCalled()
    expect(queue.add).not.toHaveBeenCalled()
  })

  it("lets a redelivery that lost the race to put the job back pass, and any other failure fail the delivery", async () => {
    const raced = aJob("failed")
    raced.retry.mockImplementation(async () => {
      raced.state = "waiting"
      throw new Error("job is not in the failed state")
    })
    await expect(
      receive(serviceWith({ stored: false, job: raced }).service)
    ).resolves.toEqual({ id: "msg_1", duplicate: true })

    const stuck = aJob("failed")
    stuck.retry.mockRejectedValue(new Error("connection reset"))
    await expect(
      receive(serviceWith({ stored: false, job: stuck }).service)
    ).rejects.toThrow("connection reset")
  })
})
