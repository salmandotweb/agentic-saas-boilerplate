import { Processor, WorkerHost } from "@nestjs/bullmq"
import { Logger } from "@nestjs/common"
import { type Job, UnrecoverableError } from "bullmq"
import { z } from "zod"

import { apiConfig } from "../../common/api.config.js"
import { IdempotencyRepository } from "../../common/idempotency/idempotency.repository.js"
import { TenantScopes } from "../../common/tenant/tenant-scopes.js"
import { queueConfig } from "../../queue/queue.config.js"
import { QUEUES } from "../../queue/queue.constants.js"
import { type JobResult, runJob, UnknownJobError } from "../../queue/run-job.js"
import { authConfig } from "../auth/auth.config.js"
import { AuthRepository } from "../auth/auth.repository.js"
import { chatConfig } from "../chat/chat.config.js"
import { StuckRepliesService } from "../chat/stuck-replies.service.js"
import { maintenanceConfig } from "./maintenance.config.js"
import {
  MaintenanceRepository,
  type WorkspacePage,
} from "./maintenance.repository.js"
import {
  PRUNE_AUTH_RECORDS_JOB,
  pruneAuthRecordsJobSchema,
} from "./prune-auth-records.job.js"
import {
  PRUNE_IDEMPOTENCY_KEYS_JOB,
  pruneIdempotencyKeysJobSchema,
} from "./prune-idempotency-keys.job.js"
import {
  SWEEP_STUCK_REPLIES_JOB,
  sweepStuckRepliesJobSchema,
} from "./sweep-stuck-replies.job.js"

/**
 * What a run throws once it has been through every Workspace and some of
 * them failed: the job fails and is kept, each Workspace's own failure is in
 * the log, and the next run takes them up again.
 */
export class MaintenanceIncompleteError extends Error {
  constructor(job: string, failed: number, visited: number) {
    super(`${job} failed in ${failed} of ${visited} Workspaces.`)
    this.name = "MaintenanceIncompleteError"
  }
}

/**
 * Consumer side of the scheduled clean-ups (architecture 06 § Scheduled
 * work): the `maintenance` queue's three jobs, each added by its Job
 * Scheduler (`MaintenanceSchedules`) and never by a request. Registered only
 * in `maintenance-worker.module.ts`, which only `WorkerModule` imports.
 *
 * - `sweep-stuck-replies` settles the chat replies nobody is writing
 *   (`StuckRepliesService`).
 * - `prune-idempotency-keys` deletes the stored answers past their expiry
 *   (`IdempotencyRepository.pruneExpired`).
 * - `prune-auth-records` deletes expired sessions, auth tokens and OAuth
 *   states, and sign-in failures past the lockout window
 *   (`AuthRepository.pruneExpired`).
 *
 * No job names a Workspace. The first two clean up tenant rows: a run asks a
 * fixed `acme_private` lookup which Workspaces have work
 * (`MaintenanceRepository`: ids only, a page at a time, in id order) and
 * then does that work **in each Workspace's own tenant scope**, one after
 * another — the runtime role cannot see past row-level security, so there is
 * no statement here that could reach two Workspaces at once, and a clean-up
 * of one never touches another's rows. The third cleans up rows no Workspace
 * owns — they carry no `workspace_id` and sit under no tenant policy — so it
 * opens no scope and needs no lookup: it works through the auth repository,
 * on the root pool that repository is already the named exception for
 * (architecture 02 § Invariants).
 *
 * A Workspace whose clean-up fails is logged and passed over, so one bad
 * Workspace does not keep the rest waiting; the run then fails as a whole
 * (`MaintenanceIncompleteError`) so the failure is not lost among the ones
 * that went well. A failed run is not retried — the next one is a minute or
 * an hour away, and takes up whatever this one left.
 */
@Processor(QUEUES.MAINTENANCE, queueConfig.workers[QUEUES.MAINTENANCE])
export class MaintenanceProcessor extends WorkerHost {
  private readonly logger = new Logger(MaintenanceProcessor.name)

  constructor(
    private readonly scopes: TenantScopes,
    private readonly workspaces: MaintenanceRepository,
    private readonly stuckReplies: StuckRepliesService,
    private readonly idempotency: IdempotencyRepository,
    private readonly auth: AuthRepository
  ) {
    super()
  }

  async process(job: Job): Promise<JobResult> {
    return runJob(this.logger, job, () => this.run(job))
  }

  private async run(job: Job): Promise<JobResult> {
    switch (job.name) {
      case SWEEP_STUCK_REPLIES_JOB:
        parsePayload(job, sweepStuckRepliesJobSchema)
        return this.sweepStuckReplies()
      case PRUNE_IDEMPOTENCY_KEYS_JOB:
        parsePayload(job, pruneIdempotencyKeysJobSchema)
        return this.pruneIdempotencyKeys()
      case PRUNE_AUTH_RECORDS_JOB:
        parsePayload(job, pruneAuthRecordsJobSchema)
        return this.pruneAuthRecords()
      default:
        throw new UnknownJobError(QUEUES.MAINTENANCE, job.name)
    }
  }

  private sweepStuckReplies(): Promise<JobResult> {
    const { staleAfterMs } = chatConfig.sweep
    return this.inEachWorkspace(
      SWEEP_STUCK_REPLIES_JOB,
      (page) => this.workspaces.workspacesWithStaleReplies(staleAfterMs, page),
      (workspaceId) => this.stuckReplies.sweep(workspaceId)
    )
  }

  private pruneIdempotencyKeys(): Promise<JobResult> {
    // One clock for the run: the lookup and every delete agree on what has
    // expired, the clock `IdempotencyInterceptor` stamps `expires_at` with.
    const now = new Date()
    return this.inEachWorkspace(
      PRUNE_IDEMPOTENCY_KEYS_JOB,
      (page) => this.workspaces.workspacesWithExpiredKeys(now, page),
      (workspaceId) => this.pruneWorkspace(workspaceId, now)
    )
  }

  /**
   * Deletes the auth module's rows that have stopped meaning anything, a
   * pass at a time: at most `batchSize` of each of the four tables, until a
   * pass removes fewer than that — no table had a full batch left — or the
   * run has had its share. One clock for the run, so every pass agrees on
   * what has expired; the repository holds each row to the database's clock
   * as well, the one that refuses an expired session, so a worker whose
   * clock runs ahead deletes nothing still in use.
   *
   * A session is deleted only once its expiry has passed, and by then
   * `AuthService.authenticate` already refuses it: no one who is signed in
   * is signed out by this.
   */
  private async pruneAuthRecords(): Promise<JobResult> {
    const { batchSize, maxBatches } = authConfig.prune
    const now = new Date()
    let items = 0
    for (let pass = 0; pass < maxBatches; pass += 1) {
      const removed = await this.auth.pruneExpired(now, batchSize)
      items += removed
      if (removed < batchSize) break
    }
    return { items }
  }

  /**
   * Deletes one Workspace's expired answers, a batch a transaction, until a
   * batch comes back short or the Workspace has had its share of this run.
   */
  private async pruneWorkspace(
    workspaceId: string,
    now: Date
  ): Promise<number> {
    const { batchSize, maxBatches } = apiConfig.idempotencyPrune
    let deleted = 0
    for (let batch = 0; batch < maxBatches; batch += 1) {
      const count = await this.scopes.run(
        {
          workspaceId,
          statementTimeoutMs: apiConfig.statementTimeouts.mutation,
        },
        () => this.idempotency.pruneExpired(workspaceId, now, batchSize)
      )
      deleted += count
      if (count < batchSize) break
    }
    return deleted
  }

  /**
   * Walks the Workspaces `list` returns, a page at a time, and runs `work`
   * for each — which opens that Workspace's scope itself. The pages are
   * keyed by the last id seen, not by what is left, so a Workspace whose
   * work failed or was left unfinished is not met twice in one run. The
   * walk ends at an empty page, not a short one: a lookup caps its page
   * (500), and a cap below `workspacePage` must not end the walk early.
   */
  private async inEachWorkspace(
    job: string,
    list: (page: WorkspacePage) => Promise<string[]>,
    work: (workspaceId: string) => Promise<number>
  ): Promise<JobResult> {
    const take = maintenanceConfig.workspacePage
    let after: string | null = null
    let items = 0
    let visited = 0
    let failed = 0
    for (;;) {
      const page = await list({ after, take })
      for (const workspaceId of page) {
        visited += 1
        try {
          items += await work(workspaceId)
        } catch (error) {
          failed += 1
          this.logger.warn(
            { workspace_id: workspaceId, err: error },
            "a workspace's clean-up failed"
          )
        }
      }
      const last = page.at(-1)
      if (last === undefined) break
      after = last
    }
    if (failed > 0) throw new MaintenanceIncompleteError(job, failed, visited)
    return { items }
  }
}

/**
 * Re-validates a payload: the job was read from the database, and may have
 * been written by another deploy.
 */
function parsePayload(job: Job, schema: z.ZodType): void {
  const payload = schema.safeParse(job.data)
  if (!payload.success) {
    throw new UnrecoverableError(
      `Invalid ${job.name} payload:\n${z.prettifyError(payload.error)}`
    )
  }
}
