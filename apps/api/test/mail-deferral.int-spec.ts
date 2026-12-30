import { randomUUID } from "node:crypto"

import { Logger } from "@nestjs/common"
import {
  type ConnectionOptions,
  createPostgresBackend,
  type Job,
  type JobsOptions,
  type PostgresPoolConfig,
  Queue,
  setDefaultBackendFactory,
  Worker,
} from "bullmq"

import { MailProcessor } from "../src/modules/mail/mail.processor.js"
import {
  MailDeliveryError,
  type MailTransport,
} from "../src/modules/mail/mail.transport.js"
import {
  SEND_MAIL_JOB,
  type SendMailJobData,
} from "../src/modules/mail/send-mail.job.js"
import { queueConfig } from "../src/queue/queue.config.js"

/**
 * A mail Resend's open circuit never sent does not spend the job's attempts
 * (architecture 06 § Mail). `OutboundHttp` refuses
 * a host's calls for `circuitOpenMs` once it has failed enough in a row, and
 * the `mail` queue's whole backoff ladder fits inside that window, so a job
 * that spent an attempt on each refusal would be dropped although Resend
 * came back a second later. `MailProcessor` moves such a job to delayed
 * instead, which the real BullMQ PostgreSQL backend counts as no attempt.
 *
 * Each case runs `MailProcessor` on a real `Worker` over a queue of its own
 * in this worker's database, so no other suite's mail is touched; the
 * transport is stubbed at its boundary. Run it with
 * `pnpm --filter api test:e2e`.
 */

setDefaultBackendFactory(createPostgresBackend)

const connection = {
  // The harness points it at this Vitest worker's own database.
  connectionString: process.env.DATABASE_URL,
  schema: queueConfig.schema,
  max: queueConfig.poolSize,
  migrate: false,
} satisfies PostgresPoolConfig as ConnectionOptions

const MAIL: SendMailJobData = {
  to: ["ada@example.com"],
  template: "verify-email",
  props: { name: "Ada", token: "t0ken" },
}

/** Two attempts a few milliseconds apart: a ladder a refusal could use up. */
const SHORT_LADDER: JobsOptions = {
  attempts: 2,
  backoff: { type: "fixed", delay: 20 },
}

const circuitOpen = () =>
  new MailDeliveryError("circuit is open", true, { retryAfterMs: 20 })
const unavailable = () => new MailDeliveryError("answered 503", true)

/**
 * Runs one mail through `MailProcessor` on a real worker until the job
 * settles, with a transport that fails with `failures` in turn and then
 * sends. Returns the stored job and how often the transport was called.
 */
async function deliverThrough(failures: Array<() => MailDeliveryError>) {
  const name = `mail-deferral-${randomUUID().slice(0, 8)}`
  let calls = 0
  const transport: MailTransport = {
    deliver: async () => {
      const fail = failures[calls]
      calls += 1
      if (fail) throw fail()
    },
  }
  const processor = new MailProcessor(transport)
  const queue = new Queue<SendMailJobData, void, string>(name, { connection })
  const worker = new Worker<SendMailJobData, void, string>(
    name,
    (job: Job<SendMailJobData, void, string>, token?: string) =>
      processor.process(job, token),
    { connection }
  )
  try {
    const { id } = await queue.add(SEND_MAIL_JOB, MAIL, SHORT_LADDER)
    let state = ""
    await vi.waitFor(
      async () => {
        state = (await queue.getJobState(id!)) as string
        expect(["completed", "failed"]).toContain(state)
      },
      { timeout: 15_000, interval: 25 }
    )
    const job = await queue.getJob(id!)
    return { state, calls, attemptsMade: job?.attemptsMade }
  } finally {
    await worker.close()
    await queue.close()
  }
}

beforeEach(() => {
  // `runJob`'s lines and the deferral's warning; the outcome is read from
  // the queue.
  for (const level of ["log", "warn", "error", "debug"] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("a mail refused by Resend's open circuit", () => {
  it("waits for the circuit past its attempts, and is sent once it closes", async () => {
    const outcome = await deliverThrough([
      circuitOpen,
      circuitOpen,
      circuitOpen,
    ])

    expect(outcome.state).toBe("completed")
    expect(outcome.calls).toBe(4)
    // Only the attempt that sent it was spent.
    expect(outcome.attemptsMade).toBe(1)
  })

  it("is not what a failure that reached Resend is: that spends an attempt", async () => {
    const outcome = await deliverThrough([
      unavailable,
      unavailable,
      unavailable,
    ])

    expect(outcome.state).toBe("failed")
    expect(outcome.calls).toBe(SHORT_LADDER.attempts)
    expect(outcome.attemptsMade).toBe(SHORT_LADDER.attempts)
  })
})
