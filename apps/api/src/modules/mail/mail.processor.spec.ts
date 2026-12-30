import { Logger } from "@nestjs/common"
import { DelayedError, type Job, UnrecoverableError } from "bullmq"

import { UnknownJobError } from "../../queue/run-job.js"

import { MailProcessor } from "./mail.processor.js"
import {
  LogTransport,
  MailDeliveryError,
  type MailTransport,
} from "./mail.transport.js"
import { SEND_MAIL_JOB, type SendMailJobData } from "./send-mail.job.js"

/**
 * `MailProcessor` hands a job to the transport and turns a failure into the
 * queue's answer: a mail that fails the same way every time stops the job,
 * one Resend's open circuit never sent waits for it without spending an
 * attempt, and anything else is retried on the `mail` queue's backoff. The
 * transport is mocked at its boundary, `MAIL_TRANSPORT`; the real queue's
 * side of a deferral is `test/mail-deferral.int-spec.ts`.
 */

const TOKEN = "worker-lock-token"

const job = (
  data: Partial<SendMailJobData> = {},
  name: string = SEND_MAIL_JOB
) =>
  ({
    id: "verify-email/1",
    name,
    queueName: "mail",
    attemptsMade: 0,
    opts: { attempts: 5 },
    data: {
      to: ["ada@example.com"],
      template: "verify-email",
      props: { name: "Ada", token: "t" },
      ...data,
    },
    moveToDelayed: vi.fn(async () => undefined),
  }) as unknown as Job<SendMailJobData, void, string> & {
    moveToDelayed: ReturnType<typeof vi.fn>
  }

function processorWith(deliver: MailTransport["deliver"]) {
  return new MailProcessor({ deliver })
}

beforeEach(() => {
  for (const level of ["log", "warn", "error", "debug"] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("MailProcessor", () => {
  it("hands the mail to the transport with the job's id as its key", async () => {
    const deliver = vi.fn(async () => undefined)

    await processorWith(deliver).process(job())

    expect(deliver).toHaveBeenCalledWith({
      to: ["ada@example.com"],
      template: "verify-email",
      props: { name: "Ada", token: "t" },
      replyTo: undefined,
      idempotencyKey: "verify-email/1",
    })
  })

  it("stops the job on a delivery that cannot succeed", async () => {
    const processor = processorWith(async () => {
      throw new MailDeliveryError("refused: private (10.0.0.0/8)", false)
    })

    await expect(processor.process(job())).rejects.toBeInstanceOf(
      UnrecoverableError
    )
  })

  it("keeps the same delivery identity when a completed mail job is redelivered", async () => {
    const accepted = new Set<string>()
    const deliver = vi.fn<MailTransport["deliver"]>(async (email) => {
      expect(email.idempotencyKey).toBeTruthy()
      accepted.add(email.idempotencyKey!)
    })
    const processor = processorWith(deliver)
    await processor.process(job())
    await processor.process(job())
    expect(deliver).toHaveBeenCalledTimes(2)
    expect(accepted).toEqual(new Set(["verify-email/1"]))
    expect(deliver.mock.calls[1]![0]).toEqual(deliver.mock.calls[0]![0])
  })

  it("leaves a delivery that may succeed later to the queue's retries", async () => {
    const failure = new MailDeliveryError("answered 503", true)
    const processor = processorWith(async () => {
      throw failure
    })

    const retried = job()

    await expect(processor.process(retried, TOKEN)).rejects.toBe(failure)
    expect(retried.moveToDelayed).not.toHaveBeenCalled()
  })

  it("waits out an open circuit without spending one of the job's attempts", async () => {
    const processor = processorWith(async () => {
      throw new MailDeliveryError("circuit is open", true, {
        retryAfterMs: 12_000,
      })
    })
    const deferred = job()
    const before = Date.now()

    await expect(processor.process(deferred, TOKEN)).rejects.toBeInstanceOf(
      DelayedError
    )

    expect(deferred.moveToDelayed).toHaveBeenCalledTimes(1)
    const [until, token] = deferred.moveToDelayed.mock.calls[0] as [
      number,
      string,
    ]
    expect(token).toBe(TOKEN)
    expect(until).toBeGreaterThanOrEqual(before + 12_000)
    expect(until).toBeLessThanOrEqual(Date.now() + 12_000)
  })

  it("leaves an open circuit to the retries when it holds no lock to move the job with", async () => {
    const failure = new MailDeliveryError("circuit is open", true, {
      retryAfterMs: 12_000,
    })
    const deferred = job()

    await expect(
      processorWith(async () => {
        throw failure
      }).process(deferred)
    ).rejects.toBe(failure)
    expect(deferred.moveToDelayed).not.toHaveBeenCalled()
  })

  it("retries a job name it does not know rather than discarding it", async () => {
    const deliver = vi.fn(async () => undefined)

    const failure = processorWith(deliver).process(job({}, "send-fax"))

    await expect(failure).rejects.toBeInstanceOf(UnknownJobError)
    await expect(failure).rejects.not.toBeInstanceOf(UnrecoverableError)
    expect(deliver).not.toHaveBeenCalled()
    // `runJob`'s line, naming the job.
    expect(Logger.prototype.error).toHaveBeenCalledWith(
      expect.objectContaining({
        queue: "mail",
        job: "send-fax",
        job_id: "verify-email/1",
        status: "failed",
      }),
      "job failed"
    )
  })

  it("stops a job whose payload no longer parses, before the transport", async () => {
    const deliver = vi.fn(async () => undefined)

    await expect(
      processorWith(deliver).process(job({ to: ["not an address"] }))
    ).rejects.toBeInstanceOf(UnrecoverableError)
    expect(deliver).not.toHaveBeenCalled()
  })

  it("renders through @acme/email, and stops a job whose props its template refuses", async () => {
    const processor = new MailProcessor(
      new LogTransport({ appUrl: "https://acme.test", showLinks: true })
    )

    await expect(processor.process(job(), TOKEN)).resolves.toBeUndefined()
    expect(Logger.prototype.log).toHaveBeenCalledWith(
      expect.objectContaining({ link: "https://acme.test/verify?token=t" }),
      "mail logged, not sent"
    )

    const refused = processor.process(job({ props: { name: "Ada" } }), TOKEN)
    await expect(refused).rejects.toBeInstanceOf(UnrecoverableError)
    await expect(refused).rejects.toThrow(/token/)
  })
})
