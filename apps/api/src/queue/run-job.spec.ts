import type { Logger } from "@nestjs/common"
import { DelayedError, type Job, UnrecoverableError } from "bullmq"
import { DrizzleQueryError } from "drizzle-orm/errors"
import { pinoHttp } from "pino-http"

import { requestLogOptions } from "../telemetry/request-log.js"

import { jobContext, runJob, UnknownJobError } from "./run-job.js"

/**
 * `runJob` wraps every processor body (architecture 06, Consuming a job):
 * each line a job writes — its own and anything its body logs — carries the
 * job's queue, name and id, and the id of the request that enqueued it
 * (scope 10); a failure says whether the queue will retry it. The lines go
 * through production's logger options into a captured stream, at the most
 * verbose level.
 */

interface Line {
  level: string
  msg: string
  [field: string]: unknown
}

function capture() {
  const lines: Line[] = []
  const { logger: pino } = pinoHttp(
    { ...requestLogOptions("worker", "production", false), level: "trace" },
    { write: (line: string) => void lines.push(JSON.parse(line) as Line) }
  )
  // The shape `new Logger(Context)` has once `useLogger` points it at pino.
  const logger = {
    log: (fields: object, msg: string) => pino.info(fields, msg),
    debug: (fields: object, msg: string) => pino.debug(fields, msg),
    warn: (fields: object, msg: string) => pino.warn(fields, msg),
    error: (fields: object, msg: string) => pino.error(fields, msg),
  } as unknown as Logger
  return { lines, logger, pino }
}

function aJob(data: object = {}, name = "send-mail"): Job {
  return {
    id: "mail/0199",
    name,
    queueName: "mail",
    attemptsMade: 1,
    opts: { attempts: 5 },
    data: { template: "welcome", ...data },
  } as unknown as Job
}

const JOB_FIELDS = { queue: "mail", job: "send-mail", job_id: "mail/0199" }

describe("runJob", () => {
  it("names the job and its request on every line the job writes", async () => {
    const { lines, logger, pino } = capture()

    await runJob(logger, aJob({ requestId: "req_started_it" }), async () => {
      await new Promise((resolve) => setTimeout(resolve, 1))
      pino.debug({ template: "welcome" }, "mail rendered")
    })

    expect(lines.map((line) => line.msg)).toEqual([
      "job started",
      "mail rendered",
      "job ok",
    ])
    for (const line of lines) {
      expect(line).toMatchObject({
        ...JOB_FIELDS,
        request_id: "req_started_it",
      })
    }
    expect(lines[0]).toMatchObject({ attempt: 2 })
    expect(lines[2]).toHaveProperty("latency_ms")
  })

  it("names no request on a job no request enqueued", async () => {
    const { lines, logger } = capture()

    await runJob(logger, aJob(), async () => undefined)

    expect(lines).toHaveLength(2)
    for (const line of lines) {
      expect(line).toMatchObject(JOB_FIELDS)
      expect(line).not.toHaveProperty("request_id")
    }
  })

  it("ignores a request id that is not one", async () => {
    const { lines, logger } = capture()

    await runJob(
      logger,
      aJob({ requestId: "not an id" }),
      async () => undefined
    )

    for (const line of lines) expect(line).not.toHaveProperty("request_id")
  })

  it("carries the job's request id into the jobs it enqueues", async () => {
    const { logger } = capture()

    let inside = {}
    await runJob(logger, aJob({ requestId: "req_started_it" }), async () => {
      inside = jobContext()
    })

    expect(inside).toEqual({ requestId: "req_started_it" })
    expect(jobContext()).toEqual({})
  })

  it("fails a job on a refused write without the values the write carried", async () => {
    const { lines, logger } = capture()
    const ANSWER = "The model's answer, which a failed job must not keep."
    const refused = new DrizzleQueryError(
      "insert into message_chunks (text) values ($1)",
      [ANSWER],
      new Error("deadlock detected")
    )

    const thrown: unknown = await runJob(logger, aJob(), async () => {
      throw refused
    }).catch((error: unknown) => error)

    // BullMQ stores the thrown error's message and stack on the failed job.
    expect(thrown).toBe(refused)
    expect(thrown).toBeInstanceOf(DrizzleQueryError)
    const { message, stack } = thrown as Error
    expect(message).toContain("insert into message_chunks")
    expect(message).not.toContain(ANSWER)
    expect(stack).not.toContain(ANSWER)
    expect(JSON.stringify(lines)).not.toContain(ANSWER)
    expect(lines.at(-1)).toMatchObject({ msg: "job failed", status: "failed" })
  })

  it("marks a job that can never succeed as discarded", async () => {
    const { lines, logger } = capture()
    const refusal = new UnrecoverableError("The mail's props no longer parse.")

    await expect(
      runJob(logger, aJob(), async () => {
        throw refusal
      })
    ).rejects.toBe(refusal)

    expect(lines.at(-1)).toMatchObject({
      ...JOB_FIELDS,
      level: "error",
      msg: "job failed",
      status: "discarded",
      err: { type: "UnrecoverableError" },
    })
  })

  it("retries a job name the worker does not know, and says so", async () => {
    const { lines, logger } = capture()

    const failure = runJob(logger, aJob({}, "start-fax"), async () => {
      throw new UnknownJobError("mail", "start-fax")
    })

    await expect(failure).rejects.toBeInstanceOf(UnknownJobError)
    await expect(failure).rejects.not.toBeInstanceOf(UnrecoverableError)
    expect(lines.at(-1)).toMatchObject({
      msg: "job failed",
      status: "failed",
      attempt: 2,
      attempts: 5,
      err: { message: 'Unknown job "start-fax" on the mail queue.' },
    })
  })

  it("lets a job set aside go without a failure line", async () => {
    const { lines, logger } = capture()

    await expect(
      runJob(logger, aJob(), async () => {
        throw new DelayedError()
      })
    ).rejects.toBeInstanceOf(DelayedError)

    expect(lines.map((line) => line.msg)).toEqual([
      "job started",
      "job set aside",
    ])
    expect(lines[1]).toMatchObject({ reason: "DelayedError" })
  })
})
