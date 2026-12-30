import { Logger } from "@nestjs/common"
import { DelayedError, type Job, UnrecoverableError } from "bullmq"

import { TenantScopes } from "../../common/tenant/tenant-scopes.js"
import { TenantStorage } from "../../common/tenant/tenant.storage.js"
import type { JobResult } from "../../queue/run-job.js"
import { UnknownJobError } from "../../queue/run-job.js"
import { aiConfig } from "./ai.config.js"
import { AiGenerationsProcessor } from "./ai-generations.processor.js"
import type {
  AiGenerationRow,
  AiGenerationsRepository,
} from "./ai-generations.repository.js"
import { GENERATION_FAILURES } from "./core/generation.js"
import type {
  AiProvider,
  ProviderEvent,
  ProviderRequest,
} from "./core/providers/ai-provider.js"
import { AiProviderRegistry } from "./core/providers/ai-provider-registry.js"
import { ProviderError } from "./core/providers/provider-error.js"
import { StubProvider } from "./core/providers/stub.js"
import { requestUsage } from "./core/providers/token-usage.js"
import { GENERATE_JOB, type GenerateJobData } from "./generate.job.js"

/**
 * `AiGenerationsProcessor` with the `StubProvider` for a model (ADR-010):
 * the claim and the settlement each in a short tenant scope, opened on a stub
 * transaction as `TenantScopes`' own spec does; the provider call between
 * them outside any scope; and a failure turned into the queue's answer — a
 * retry while the ladder lasts, a settled `failed` generation after it or at
 * once for a failure that cannot change. The repository is mocked at its
 * boundary; `test/ai-generations.e2e-spec.ts` runs the same job against the
 * database.
 */

const WORKSPACE = "01990000-0000-7000-8000-000000000020"
const GENERATION = "01990000-0000-7000-8000-000000000021"
const TOKEN = "worker-lock-token"

type TestJob = Job<GenerateJobData, JobResult, string> & {
  moveToDelayed: ReturnType<typeof vi.fn>
}

function aJob(
  overrides: { attemptsMade?: number; data?: unknown; name?: string } = {}
): TestJob {
  return {
    id: `generate/${GENERATION}`,
    name: overrides.name ?? GENERATE_JOB,
    queueName: "ai",
    attemptsMade: overrides.attemptsMade ?? 0,
    opts: { attempts: 4 },
    data: overrides.data ?? {
      workspaceId: WORKSPACE,
      generationId: GENERATION,
    },
    moveToDelayed: vi.fn(async () => undefined),
  } as unknown as TestJob
}

function aRow(overrides: Partial<AiGenerationRow> = {}): AiGenerationRow {
  return {
    id: GENERATION,
    workspaceId: WORKSPACE,
    createdBy: null,
    model: "anthropic:claude-opus-5-6",
    prompt: "Draft a welcome email.",
    output: null,
    state: "running",
    failure: null,
    inputTokens: null,
    outputTokens: null,
    createdAt: new Date("2026-09-28T10:00:00.000Z"),
    completedAt: null,
    ...overrides,
  }
}

/**
 * A provider that answers as `inner` does and records, for each call, the
 * request it was sent and whether a tenant scope was open around it.
 */
function observed(inner: AiProvider) {
  const calls: { request: ProviderRequest; inScope: boolean }[] = []
  const provider: AiProvider = {
    key: inner.key,
    contextWindow: (model) => inner.contextWindow(model),
    run(request, signal) {
      calls.push({ request, inScope: TenantStorage.current() !== undefined })
      return inner.run(request, signal)
    },
  }
  return { provider, calls }
}

/** A provider whose every call fails with `error`, as an adapter throws it. */
function failing(error: ProviderError): AiProvider {
  return {
    key: "anthropic",
    contextWindow: () => 200_000,
    // eslint-disable-next-line require-yield -- it fails before its first event
    async *run(): AsyncIterable<ProviderEvent> {
      throw error
    },
  }
}

function setup(provider: AiProvider, claimed: AiGenerationRow | null = aRow()) {
  const scoped: string[] = []
  const repository = {
    claim: vi.fn(async () => {
      scoped.push(`claim:${TenantStorage.current()?.workspaceId}`)
      return claimed
    }),
    settle: vi.fn(async (_workspace: string, _id: string, outcome: object) => {
      scoped.push(`settle:${TenantStorage.current()?.workspaceId}`)
      return claimed ? { ...claimed, ...outcome } : null
    }),
  }
  const scopes = new TenantScopes({
    transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ execute: vi.fn() }),
  } as never)
  const processor = new AiGenerationsProcessor(
    scopes,
    repository as unknown as AiGenerationsRepository,
    new AiProviderRegistry([provider])
  )
  return { processor, repository, scoped }
}

beforeEach(() => {
  for (const level of ["log", "warn", "error", "debug"] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("AiGenerationsProcessor", () => {
  it("claims the generation, calls the model outside any scope and settles it succeeded", async () => {
    const { provider, calls } = observed(
      new StubProvider("anthropic", { tokenCount: 42 })
    )
    const { processor, repository, scoped } = setup(provider)

    await expect(processor.process(aJob(), TOKEN)).resolves.toEqual({
      items: 1,
    })

    expect(repository.claim).toHaveBeenCalledWith(WORKSPACE, GENERATION)
    expect(calls).toHaveLength(1)
    expect(calls[0]!.inScope).toBe(false)
    expect(calls[0]!.request).toEqual({
      model: "claude-opus-5-6",
      params: {},
      system: aiConfig.systemPrompt,
      messages: [{ role: "user", content: "Draft a welcome email." }],
      tools: [],
      maxOutputTokens: aiConfig.maxOutputTokens,
    })
    // The AI page draws the answer as written, so the model is asked for
    // text a reader can take as it comes.
    expect(calls[0]!.request.system).toContain(
      "Write plain text without Markdown."
    )
    expect(repository.settle).toHaveBeenCalledWith(WORKSPACE, GENERATION, {
      state: "succeeded",
      output: expect.stringMatching(/^Stub completion [0-9a-f]{64}$/),
      inputTokens: 42,
      outputTokens: 42,
    })
    // Two short scopes, the claim's and the settlement's, each its Workspace's.
    expect(scoped).toEqual([`claim:${WORKSPACE}`, `settle:${WORKSPACE}`])
  })

  it("never runs a generation that is already settled or gone", async () => {
    const { provider, calls } = observed(new StubProvider())
    const { processor, repository } = setup(provider, null)

    await expect(processor.process(aJob(), TOKEN)).resolves.toEqual({
      items: 0,
    })

    expect(calls).toEqual([])
    expect(repository.settle).not.toHaveBeenCalled()
  })

  it("leaves a retryable failure to the queue's ladder while attempts remain", async () => {
    const { processor, repository } = setup(
      new StubProvider("anthropic", { failureRate: 1 })
    )
    const job = aJob({ attemptsMade: 1 })

    const attempt = processor.process(job, TOKEN)

    await expect(attempt).rejects.toBeInstanceOf(ProviderError)
    await expect(attempt).rejects.toMatchObject({
      code: "transport",
      retryable: true,
    })
    await expect(attempt).rejects.not.toBeInstanceOf(UnrecoverableError)
    expect(repository.settle).not.toHaveBeenCalled()
    expect(job.moveToDelayed).not.toHaveBeenCalled()
  })

  it("settles a retryable failure failed on the last attempt, in words the reader can act on", async () => {
    const { processor, repository } = setup(
      new StubProvider("anthropic", { failureRate: 1 })
    )

    await expect(
      processor.process(aJob({ attemptsMade: 3 }), TOKEN)
    ).rejects.toMatchObject({ code: "transport" })

    expect(repository.settle).toHaveBeenCalledWith(WORKSPACE, GENERATION, {
      state: "failed",
      failure: GENERATION_FAILURES.transport,
      inputTokens: null,
      outputTokens: null,
    })
  })

  it("settles a permanent failure at once and stops the retries, keeping the provider's words out of the row", async () => {
    const { processor, repository } = setup(
      failing(new ProviderError("authentication", false, { status: 401 }))
    )

    const attempt = processor.process(aJob(), TOKEN)

    await expect(attempt).rejects.toBeInstanceOf(UnrecoverableError)
    expect(repository.settle).toHaveBeenCalledTimes(1)
    const [, , outcome] = repository.settle.mock.calls[0]!
    expect(outcome).toEqual({
      state: "failed",
      failure: GENERATION_FAILURES.authentication,
      inputTokens: null,
      outputTokens: null,
    })
    expect(JSON.stringify(outcome)).not.toMatch(/401|Model provider/)
  })

  it("settles a model this worker has no provider for as failed, without a call", async () => {
    const { provider, calls } = observed(new StubProvider("openai"))
    const { processor, repository } = setup(provider)

    await expect(processor.process(aJob(), TOKEN)).rejects.toBeInstanceOf(
      UnrecoverableError
    )

    expect(calls).toEqual([])
    expect(repository.settle).toHaveBeenCalledWith(
      WORKSPACE,
      GENERATION,
      expect.objectContaining({
        state: "failed",
        failure: GENERATION_FAILURES.unavailable,
      })
    )
  })

  it("settles a refusal failed, with its usage", async () => {
    const refusing: AiProvider = {
      key: "anthropic",
      contextWindow: () => 200_000,
      async *run(): AsyncIterable<ProviderEvent> {
        yield { type: "text", delta: "I can't help with that." }
        yield {
          type: "done",
          stopReason: "refusal",
          usage: requestUsage({
            inputTokens: 10,
            cachedInputTokens: 2,
            outputTokens: 5,
          }),
        }
      },
    }
    const { processor, repository } = setup(refusing)

    await expect(processor.process(aJob(), TOKEN)).resolves.toEqual({
      items: 1,
    })
    expect(repository.settle).toHaveBeenCalledWith(WORKSPACE, GENERATION, {
      state: "failed",
      failure: GENERATION_FAILURES.refusal,
      inputTokens: 12,
      outputTokens: 5,
    })
  })

  it("waits out the provider's open circuit without spending an attempt", async () => {
    const { processor, repository } = setup(
      failing(new ProviderError("transport", true, { retryAfterMs: 12_000 }))
    )
    const job = aJob({ attemptsMade: 3 })
    const before = Date.now()

    await expect(processor.process(job, TOKEN)).rejects.toBeInstanceOf(
      DelayedError
    )

    expect(job.moveToDelayed).toHaveBeenCalledTimes(1)
    const [until, token] = job.moveToDelayed.mock.calls[0] as [number, string]
    expect(until).toBeGreaterThanOrEqual(before + 12_000)
    expect(token).toBe(TOKEN)
    expect(repository.settle).not.toHaveBeenCalled()
  })

  it("discards a payload that no longer parses, before it claims anything", async () => {
    const { processor, repository } = setup(new StubProvider())

    await expect(
      processor.process(aJob({ data: { workspaceId: "nope" } }), TOKEN)
    ).rejects.toBeInstanceOf(UnrecoverableError)
    expect(repository.claim).not.toHaveBeenCalled()
  })

  it("leaves a job it does not know to be retried", async () => {
    const { processor, repository } = setup(new StubProvider())

    await expect(
      processor.process(aJob({ name: "no-such-job" }), TOKEN)
    ).rejects.toBeInstanceOf(UnknownJobError)
    expect(repository.claim).not.toHaveBeenCalled()
  })
})
