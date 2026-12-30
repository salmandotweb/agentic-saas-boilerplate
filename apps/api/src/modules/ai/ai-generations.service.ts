import { InjectQueue } from "@nestjs/bullmq"
import { Injectable, Logger } from "@nestjs/common"
import type { AiGenerationState } from "@acme/shared/constants/enums"
import { parseModelBinding } from "@acme/shared/constants/models"
import type { Queue } from "bullmq"

import { apiConfig } from "../../common/api.config.js"
import {
  CursorCodec,
  type PageRequest,
  type Paged,
} from "../../common/http/cursor.js"
import { Problems } from "../../common/problems/problem.exception.js"
import { TenantScopes } from "../../common/tenant/tenant-scopes.js"
import { afterTenantCommit } from "../../common/tenant/tenant.storage.js"
import type { WorkspaceContext } from "../../common/tenant/workspace-context.js"
import { queueConfig } from "../../queue/queue.config.js"
import { QUEUES } from "../../queue/queue.constants.js"
import { jobContext } from "../../queue/run-job.js"
import type { Permission } from "../workspaces/core/roles.js"
import { WorkspacesService } from "../workspaces/workspaces.service.js"
import { aiConfig } from "./ai.config.js"
import {
  type AiGenerationRow,
  AiGenerationsRepository,
} from "./ai-generations.repository.js"
import { GENERATION_FAILURES } from "./core/generation.js"
import {
  GENERATE_JOB,
  type GenerateJobData,
  generateJobId,
  generateJobSchema,
} from "./generate.job.js"
import { ProviderAvailability } from "./provider-availability.js"

export type AiQueue = Queue<GenerateJobData, void, typeof GENERATE_JOB>

export interface AiGeneration {
  id: string
  workspaceId: string
  /** Null once the account that asked is gone. */
  createdBy: string | null
  model: string
  prompt: string
  output: string | null
  state: AiGenerationState
  failure: string | null
  inputTokens: number | null
  outputTokens: number | null
  createdAt: Date
  completedAt: Date | null
}

export interface CreateAiGenerationInput {
  prompt: string
  /** A `provider:model` binding from `MODEL_CHOICES`; the default when absent. */
  model?: string | undefined
}

/** The refusal when no worker of this deployment could run the model. */
const PROVIDER_UNAVAILABLE =
  "AI isn't set up for this model on this deployment. Choose another model, or ask whoever runs it to add the provider."

export function toAiGeneration(row: AiGenerationRow): AiGeneration {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    createdBy: row.createdBy,
    model: row.model,
    prompt: row.prompt,
    output: row.output,
    state: row.state,
    failure: row.failure,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    createdAt: row.createdAt,
    completedAt: row.completedAt,
  }
}

/**
 * AI generations (scope 07): a Member's prompt, queued for the worker, which
 * makes the one provider call and records what came back (ADR-010). Nothing
 * here reaches a provider — the HTTP process holds no credential — so a
 * create checks, writes a `queued` row and enqueues its job once the row has
 * committed. Each method takes the request's `WorkspaceContext` and re-checks
 * the caller's permission inside the transaction: reading is
 * `workspace:read`, every Member's; asking is `ai:generate`, `member` and up.
 */
@Injectable()
export class AiGenerationsService {
  private readonly logger = new Logger(AiGenerationsService.name)

  constructor(
    private readonly repository: AiGenerationsRepository,
    private readonly workspaces: WorkspacesService,
    private readonly providers: ProviderAvailability,
    private readonly cursors: CursorCodec,
    private readonly scopes: TenantScopes,
    @InjectQueue(QUEUES.AI) private readonly queue: AiQueue
  ) {}

  /** Newest first; one keyset page. */
  async list(
    scope: WorkspaceContext,
    page: PageRequest
  ): Promise<Paged<AiGeneration>> {
    await this.authorize(scope, "workspace:read")
    const { rows, nextCursor } = await this.cursors.read(
      ["ai_generations", scope.workspaceId],
      page,
      (keyset) => this.repository.listForWorkspace(scope.workspaceId, keyset),
      (row) => [row.cursorAt, row.id]
    )
    return { items: rows.map(toAiGeneration), nextCursor }
  }

  async get(
    scope: WorkspaceContext,
    generationId: string
  ): Promise<AiGeneration> {
    await this.authorize(scope, "workspace:read")
    const row = await this.repository.findInWorkspace(
      scope.workspaceId,
      generationId
    )
    if (!row) throw Problems.notFound("Generation not found.")
    return toAiGeneration(row)
  }

  /**
   * Queues a generation, in order: `409 provider_unavailable` when this
   * deployment's workers have no provider for the model
   * (`MODEL_PROVIDERS_CONFIGURED`), so nothing is spent on a job no worker
   * could run; `403 plan_limit_reached` when the month's allowance
   * (`generationsPerMonth`, counted from the start of the UTC month on the
   * database's clock, with the Workspace row held so two creates take turns)
   * is used up; then the `queued` row, and its `generate` job once the row
   * has committed. A job that cannot be queued leaves no generation waiting
   * for a worker that will never come: it is failed at once (`failUnstarted`).
   */
  async create(
    scope: WorkspaceContext,
    input: CreateAiGenerationInput
  ): Promise<AiGeneration> {
    await this.authorize(scope, "ai:generate")
    const model = input.model ?? aiConfig.defaultModel
    const binding = parseModelBinding(model)
    if (!binding || !this.providers.isConfigured(binding.provider)) {
      throw Problems.providerUnavailable(PROVIDER_UNAVAILABLE)
    }

    const { workspaceId } = scope
    // Counted on the transaction's own clock, the one the row is stamped
    // with below: a create that waited past midnight for the lock counts
    // the month it will land in, not the one the application clock reads.
    await this.workspaces.assertWithinPlan(
      workspaceId,
      "generationsPerMonth",
      () => this.repository.countStartedThisMonth(workspaceId)
    )
    const row = await this.repository.insert({
      workspaceId,
      createdBy: scope.actor.kind === "user" ? scope.actor.userId : null,
      model,
      prompt: input.prompt,
      state: "queued",
    })

    // Read now, inside the request, so the job's lines name its request.
    const data = generateJobSchema.parse({
      workspaceId,
      generationId: row.id,
      ...jobContext(),
    })
    afterTenantCommit(async () => {
      try {
        await this.queue.add(GENERATE_JOB, data, {
          ...queueConfig.jobOptions[QUEUES.AI],
          jobId: generateJobId(row.id),
        })
      } catch (error) {
        // The row committed and its job did not, so no worker will ever take
        // it. Fail it now, then report the lost enqueue as every failed
        // callback is reported (`TenantScopes`).
        await this.failUnstarted(workspaceId, row.id)
        throw error
      }
    })
    return toAiGeneration(row)
  }

  /**
   * A generation whose job never reached the queue, settled `failed` in a
   * short scope of its own, after the request's has committed: the reader
   * sees a sentence they can act on instead of a generation queued forever,
   * and the page stops polling it. It still counts against the month, as
   * every generation written this month does. A worker that did get the job
   * after all and claimed it first keeps it (`failUnstarted` is guarded on
   * `queued`). A failure here is logged and goes no further: the enqueue's
   * own is the one the request reports.
   */
  private async failUnstarted(
    workspaceId: string,
    generationId: string
  ): Promise<void> {
    try {
      await this.scopes.run(
        {
          workspaceId,
          statementTimeoutMs: apiConfig.statementTimeouts.mutation,
        },
        () =>
          this.repository.failUnstarted(
            workspaceId,
            generationId,
            GENERATION_FAILURES.notStarted
          )
      )
    } catch (error) {
      this.logger.error(
        { workspace_id: workspaceId, generation_id: generationId, err: error },
        "a generation whose job was lost could not be failed"
      )
    }
  }

  /**
   * Checks `permission` against the caller's role, read again inside the
   * transaction. The routes take a session alone, so a service token never
   * reaches here; one that did is refused.
   */
  private async authorize(
    scope: WorkspaceContext,
    permission: Permission
  ): Promise<void> {
    if (scope.actor.kind !== "user") {
      throw Problems.forbidden("A service token cannot use AI generations.")
    }
    await this.workspaces.requirePermission(
      scope.workspaceId,
      scope.actor.userId,
      permission
    )
  }
}
