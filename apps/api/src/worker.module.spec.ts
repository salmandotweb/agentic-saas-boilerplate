import { readdirSync } from "node:fs"
import { join } from "node:path"

import { WorkerHost } from "@nestjs/bullmq"
import { Logger, type Type } from "@nestjs/common"
import { MODULE_METADATA } from "@nestjs/common/constants"
import { Test } from "@nestjs/testing"
import { type Job, UnrecoverableError } from "bullmq"

import { queueConfig } from "./queue/queue.config.js"
import { QUEUE_NAMES, QUEUES, type QueueName } from "./queue/queue.constants.js"
import { UnknownJobError } from "./queue/run-job.js"

/**
 * Every processor the worker registers keeps architecture 06's rules
 * (Consuming a job; § Invariants): it is found in the providers of each
 * `modules/<f>/<f>-worker.module.ts` — the only place a processor may be
 * provided, and `worker.module.ts` the only importer of those — so one added
 * later is held to them with no change here. Every queue in `QUEUES` has one,
 * because a queue with no processor behind it is where work goes to die.
 * Each:
 *
 * - is on a queue in `QUEUES`, with its `queueConfig.workers` entry;
 * - runs its body in `runJob`, whose `job started` and `job failed` lines
 *   name the job;
 * - throws the retryable `UnknownJobError` on a job name it does not know,
 *   before it touches a dependency;
 * - logs no failure from `@OnWorkerEvent("failed")`, which `runJob` has.
 *
 * Each processor is built by Nest with every dependency an empty stand-in,
 * which an unknown name must never reach. `WorkerModule` itself is not
 * imported: its `CoreModule` validates the environment when it loads.
 */

/**
 * `@nestjs/bullmq`'s metadata keys (its `bull.constants.js`, which the
 * package does not export). If a release renames them, no processor is
 * found on a queue and the first case fails.
 */
const PROCESSOR_METADATA = "bullmq:processor_metadata"
const WORKER_METADATA = "bullmq:worker_metadata"
const ON_WORKER_EVENT_METADATA = "bullmq:worker_events_metadata"

const MODULES = join(import.meta.dirname, "modules")

/** Every `WorkerHost` a `*-worker.module.ts` provides, with its file. */
async function registeredProcessors(): Promise<
  Array<{ file: string; processor: Type<WorkerHost> }>
> {
  const found: Array<{ file: string; processor: Type<WorkerHost> }> = []
  for (const feature of readdirSync(MODULES, { withFileTypes: true })) {
    if (!feature.isDirectory()) continue
    const directory = join(MODULES, feature.name)
    for (const file of readdirSync(directory)) {
      if (!file.endsWith("-worker.module.ts")) continue
      const exported = (await import(join(directory, file))) as Record<
        string,
        unknown
      >
      for (const module of Object.values(exported)) {
        const providers: unknown[] =
          typeof module === "function"
            ? (Reflect.getMetadata(MODULE_METADATA.PROVIDERS, module) ?? [])
            : []
        for (const provider of providers) {
          if (
            typeof provider === "function" &&
            provider.prototype instanceof WorkerHost
          ) {
            found.push({
              file: `${feature.name}/${file}`,
              processor: provider as Type<WorkerHost>,
            })
          }
        }
      }
    }
  }
  return found
}

const processors = await registeredProcessors()

function queueOf(processor: Type<WorkerHost>): QueueName | undefined {
  const options = Reflect.getMetadata(PROCESSOR_METADATA, processor) as
    { name?: QueueName } | undefined
  return options?.name
}

/** A job under a name no processor knows, as BullMQ would hand it over. */
function anUnknownJob(queueName: string): Job {
  return {
    id: "probe/1",
    name: "no-such-job",
    queueName,
    attemptsMade: 0,
    opts: { attempts: 5 },
    data: {},
  } as unknown as Job
}

beforeEach(() => {
  for (const level of ["log", "warn", "error", "debug"] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("the worker's processors", () => {
  it("are found, one on each queue", () => {
    expect(
      processors.map(({ processor }) => queueOf(processor)).toSorted()
    ).toEqual([...QUEUE_NAMES].toSorted())
  })

  describe.each(processors)("$processor.name ($file)", ({ processor }) => {
    it("is on a live queue, with its queueConfig.workers entry", () => {
      const queue = queueOf(processor)

      expect(Object.values(QUEUES)).toContain(queue)
      expect(Reflect.getMetadata(WORKER_METADATA, processor)).toEqual(
        queueConfig.workers[queue!]
      )
    })

    it("runs a job it does not know in runJob and leaves it to be retried", async () => {
      const queue = queueOf(processor)!
      const fixture = await Test.createTestingModule({
        providers: [processor],
      })
        .useMocker(() => ({}))
        .compile()
      const host = fixture.get(processor)

      const failure = host.process(anUnknownJob(queue), "worker-token")

      await expect(failure).rejects.toBeInstanceOf(UnknownJobError)
      await expect(failure).rejects.not.toBeInstanceOf(UnrecoverableError)
      const named = { queue, job: "no-such-job", job_id: "probe/1" }
      expect(Logger.prototype.debug).toHaveBeenCalledWith(
        expect.objectContaining({ ...named, attempt: 1 }),
        "job started"
      )
      expect(Logger.prototype.error).toHaveBeenCalledWith(
        expect.objectContaining({
          ...named,
          attempt: 1,
          attempts: 5,
          status: "failed",
          err: expect.any(UnknownJobError),
        }),
        "job failed"
      )
    })

    it('logs no failure from @OnWorkerEvent("failed")', () => {
      const prototype = processor.prototype as Record<string, unknown>
      const failedHandlers = Object.getOwnPropertyNames(prototype).filter(
        (name) => {
          const method = prototype[name]
          if (typeof method !== "function") return false
          const event = Reflect.getMetadata(
            ON_WORKER_EVENT_METADATA,
            method
          ) as { eventName?: string } | undefined
          return event?.eventName === "failed"
        }
      )

      expect(failedHandlers).toEqual([])
    })
  })
})
