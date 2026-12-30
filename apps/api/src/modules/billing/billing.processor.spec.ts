import { Logger } from "@nestjs/common"
import { Test } from "@nestjs/testing"
import { DelayedError, type Job, UnrecoverableError } from "bullmq"

import { QUEUES } from "../../queue/queue.constants.js"
import {
  APPLY_BILLING_EVENT_JOB,
  type ApplyBillingEventJobData,
} from "./apply-billing-event.job.js"
import { BillingEventsService } from "./billing-events.service.js"
import { BillingProcessor } from "./billing.processor.js"
import { DodoPaymentsError } from "./dodo-payments.types.js"

/**
 * `BillingProcessor` (architecture 06 § Consuming a job; architecture 11):
 * the payload re-validated, and each failure sorted by what a later attempt
 * could change. `worker.module.spec.ts` holds it to the rules every
 * processor keeps; what applying an event does is `billing-state.spec.ts`'s
 * and `test/billing.e2e-spec.ts`'s.
 */

const events = { apply: vi.fn() }
let processor: BillingProcessor

function aJob(
  data: unknown = { eventId: "msg_1" },
  name: string = APPLY_BILLING_EVENT_JOB
) {
  return {
    id: "billing-event/msg_1",
    name,
    queueName: QUEUES.BILLING,
    data,
    attemptsMade: 0,
    opts: { attempts: 8 },
    moveToDelayed: vi.fn(async () => undefined),
  } as unknown as Job<ApplyBillingEventJobData, { items: number }, string> & {
    moveToDelayed: ReturnType<typeof vi.fn>
  }
}

beforeEach(async () => {
  vi.resetAllMocks()
  for (const level of ["log", "warn", "error", "debug"] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
  }
  const fixture = await Test.createTestingModule({
    providers: [
      BillingProcessor,
      { provide: BillingEventsService, useValue: events },
    ],
  }).compile()
  processor = fixture.get(BillingProcessor)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("BillingProcessor", () => {
  it("applies the stored event its payload names", async () => {
    events.apply.mockResolvedValue({ items: 1 })
    await expect(processor.process(aJob(), "token")).resolves.toEqual({
      items: 1,
    })
    expect(events.apply).toHaveBeenCalledWith("msg_1")
  })

  it.each([null, {}, { eventId: "" }, { eventId: 42 }, [], "msg_1"])(
    "discards a payload that does not parse: %j",
    async (data) => {
      await expect(
        processor.process(aJob(data), "token")
      ).rejects.toBeInstanceOf(UnrecoverableError)
      expect(events.apply).not.toHaveBeenCalled()
    }
  )

  it("discards an event the provider refuses, or answers unreadably", async () => {
    for (const kind of ["rejected", "invalid_response"] as const) {
      events.apply.mockRejectedValueOnce(
        new DodoPaymentsError(
          kind,
          "The billing provider did not complete GET /subscriptions/sub_1."
        )
      )
      const failure = processor.process(aJob(), "token")
      await expect(failure).rejects.toBeInstanceOf(UnrecoverableError)
    }
  })

  it("retries an outage on the queue's ladder", async () => {
    const outage = new DodoPaymentsError(
      "unavailable",
      "The billing provider did not answer."
    )
    events.apply.mockRejectedValue(outage)
    await expect(processor.process(aJob(), "token")).rejects.toBe(outage)
  })

  it("waits out the provider's open circuit without spending an attempt", async () => {
    events.apply.mockRejectedValue(
      new DodoPaymentsError("unavailable", "The circuit is open.", {
        retryAfterMs: 30_000,
      })
    )
    const job = aJob()
    const before = Date.now()
    await expect(processor.process(job, "token")).rejects.toBeInstanceOf(
      DelayedError
    )
    const [until, token] = job.moveToDelayed.mock.calls[0] as [number, string]
    expect(token).toBe("token")
    expect(until).toBeGreaterThanOrEqual(before + 30_000)
  })

  it("rethrows anything else for BullMQ to retry", async () => {
    const fault = new Error("connection reset")
    events.apply.mockRejectedValue(fault)
    await expect(processor.process(aJob(), "token")).rejects.toBe(fault)
  })
})
