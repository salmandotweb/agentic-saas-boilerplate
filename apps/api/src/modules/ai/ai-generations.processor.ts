import { Processor, WorkerHost } from "@nestjs/bullmq"
import { Logger } from "@nestjs/common"
import { DelayedError, type Job, UnrecoverableError } from "bullmq"
import { z } from "zod"

import { apiConfig } from "../../common/api.config.js"
import { TenantScopes } from "../../common/tenant/tenant-scopes.js"
import { queueConfig } from "../../queue/queue.config.js"
import { QUEUES } from "../../queue/queue.constants.js"
import { type JobResult, runJob, UnknownJobError } from "../../queue/run-job.js"
import { aiConfig } from "./ai.config.js"
import {
  type AiGenerationRow,
  AiGenerationsRepository,
} from "./ai-generations.repository.js"
import {
  collectCompletion,
  type Completion,
  type GenerationOutcome,
  outcomeOf,
  providerFailure,
} from "./core/generation.js"
import { AiProviderRegistry } from "./core/providers/ai-provider-registry.js"
import {
  ProviderError,
  providerError,
} from "./core/providers/provider-error.js"
import {
  GENERATE_JOB,
  type GenerateJobData,
  generateJobSchema,
} from "./generate.job.js"

type GenerateJob = Job<GenerateJobData, JobResult, string>

/**
 * Consumer side of AI generations (scope 07, ADR-010): one provider call per
 * `generate` job. Registered only in `ai-generations-worker.module.ts`, which
 * only `WorkerModule` imports, so the HTTP process never holds a credential
 * or a model's answer in flight.
 *
 * Each job, inside `runJob`:
 *
 * 1. **Claims** the generation — `running`, in a short tenant scope of its
 *    own. One that is settled already, or gone with its Workspace, is never
 *    run again: a repeated delivery does nothing.
 * 2. **Calls the provider outside any scope**, since the call can take
 *    minutes and a scope would hold its pooled connection throughout
 *    (`OutboundHttp` refuses inside one). The answer's text and usage are
 *    collected as they stream.
 * 3. **Settles** it in a second short scope: `succeeded` with the answer and
 *    its tokens, or `failed` with a sentence its reader can act on — never
 *    the provider's own message, which `ProviderError` does not carry.
 *
 * A retryable failure is thrown while the `ai` queue's ladder has attempts
 * left, the generation still `running`; the last attempt settles it
 * `failed`. A call the provider's open circuit refused was never made, so it
 * waits for the circuit without spending an attempt. A permanent failure
 * settles at once and stops the retries. Nothing here logs a prompt or an
 * answer.
 */
@Processor(QUEUES.AI, queueConfig.workers[QUEUES.AI])
export class AiGenerationsProcessor extends WorkerHost {
  private readonly logger = new Logger(AiGenerationsProcessor.name)

  constructor(
    private readonly scopes: TenantScopes,
    private readonly repository: AiGenerationsRepository,
    private readonly providers: AiProviderRegistry
  ) {
    super()
  }

  async process(job: GenerateJob, token?: string): Promise<JobResult> {
    return runJob(this.logger, job, () => this.generate(job, token))
  }

  private async generate(
    job: GenerateJob,
    token: string | undefined
  ): Promise<JobResult> {
    if (job.name !== GENERATE_JOB) {
      throw new UnknownJobError(QUEUES.AI, job.name)
    }

    // Re-validate: this job may have been written by an older deploy.
    const payload = generateJobSchema.safeParse(job.data)
    if (!payload.success) {
      throw new UnrecoverableError(
        `Invalid ${GENERATE_JOB} payload:\n${z.prettifyError(payload.error)}`
      )
    }
    const { workspaceId, generationId } = payload.data

    const generation = await this.inScope(workspaceId, () =>
      this.repository.claim(workspaceId, generationId)
    )
    if (!generation) return { items: 0 }

    let outcome: GenerationOutcome
    try {
      outcome = outcomeOf(await this.complete(generation))
    } catch (error) {
      const failure =
        error instanceof ProviderError
          ? error
          : providerError(error, new AbortController().signal)
      if (failure.retryable) {
        if (neverSent(failure) && token) {
          await job.moveToDelayed(Date.now() + failure.retryAfterMs, token)
          throw new DelayedError()
        }
        // Retried on the `ai` queue's ladder; the row stays `running`.
        if (attemptsRemain(job)) throw failure
      }
      await this.settle(
        workspaceId,
        generationId,
        providerFailure(failure.code)
      )
      // The ladder is spent: the job is failed, and kept, as it was thrown.
      if (failure.retryable) throw failure
      throw new UnrecoverableError(failure.message)
    }

    const settled = await this.settle(workspaceId, generationId, outcome)
    return { items: settled ? 1 : 0 }
  }

  /** The one provider call, outside any tenant scope. */
  private async complete(generation: AiGenerationRow): Promise<Completion> {
    const { provider, model } = this.providers.resolve(generation.model)
    return collectCompletion(
      provider.run(
        {
          model,
          params: {},
          system: aiConfig.systemPrompt,
          messages: [{ role: "user", content: generation.prompt }],
          tools: [],
          maxOutputTokens: aiConfig.maxOutputTokens,
        },
        new AbortController().signal
      )
    )
  }

  /** The settlement, once: null when another delivery settled it first. */
  private settle(
    workspaceId: string,
    generationId: string,
    outcome: GenerationOutcome
  ): Promise<AiGenerationRow | null> {
    return this.inScope(workspaceId, () =>
      this.repository.settle(workspaceId, generationId, outcome)
    )
  }

  /** A short scope of the job's Workspace, at the `mutation` timeout. */
  private inScope<T>(workspaceId: string, fn: () => Promise<T>): Promise<T> {
    return this.scopes.run(
      { workspaceId, statementTimeoutMs: apiConfig.statementTimeouts.mutation },
      fn
    )
  }
}

/**
 * A call the provider's open circuit refused (`OutboundHttp`): it has a wait
 * and no status, because it was never sent.
 */
function neverSent(
  failure: ProviderError
): failure is ProviderError & { retryAfterMs: number } {
  return failure.retryAfterMs !== undefined && failure.status === undefined
}

/** Whether BullMQ will deliver the job again after this attempt fails. */
function attemptsRemain(job: GenerateJob): boolean {
  return job.attemptsMade + 1 < (job.opts?.attempts ?? 1)
}
