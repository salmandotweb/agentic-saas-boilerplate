import { Logger } from "@nestjs/common"
import { type Job, UnrecoverableError } from "bullmq"

import { apiConfig } from "../../common/api.config.js"
import type { IdempotencyRepository } from "../../common/idempotency/idempotency.repository.js"
import { TenantScopes } from "../../common/tenant/tenant-scopes.js"
import { TenantStorage } from "../../common/tenant/tenant.storage.js"
import { UnknownJobError } from "../../queue/run-job.js"
import { authConfig } from "../auth/auth.config.js"
import type { AuthRepository } from "../auth/auth.repository.js"
import { chatConfig } from "../chat/chat.config.js"
import type { StuckRepliesService } from "../chat/stuck-replies.service.js"
import { maintenanceConfig } from "./maintenance.config.js"
import {
  MaintenanceIncompleteError,
  MaintenanceProcessor,
} from "./maintenance.processor.js"
import type {
  MaintenanceRepository,
  WorkspacePage,
} from "./maintenance.repository.js"
import { PRUNE_AUTH_RECORDS_JOB } from "./prune-auth-records.job.js"
import { PRUNE_IDEMPOTENCY_KEYS_JOB } from "./prune-idempotency-keys.job.js"
import { SWEEP_STUCK_REPLIES_JOB } from "./sweep-stuck-replies.job.js"

/**
 * `MaintenanceProcessor` with its lookups, the sweep and the idempotency and
 * auth repositories mocked at their boundary: how a run walks the Workspaces
 * a lookup returns, that each Workspace's work runs in that Workspace's
 * scope and no other, what a failing Workspace does to the rest, and that
 * the auth prune — rows no Workspace owns — opens no scope at all.
 * `test/maintenance.e2e-spec.ts` and `test/auth-prune.e2e-spec.ts` run the
 * jobs against the database.
 */

const PAGE = maintenanceConfig.workspacePage

/** `count` Workspace ids, in the order a lookup returns them. */
function workspaceIds(count: number, from = 0): string[] {
  return Array.from(
    { length: count },
    (_, index) =>
      `01990000-0000-7000-8000-${String(from + index).padStart(12, "0")}`
  )
}

function aJob(name: string, data: unknown = {}): Job {
  return {
    id: `repeat:${name}:1`,
    name,
    queueName: "maintenance",
    attemptsMade: 0,
    opts: { attempts: 1 },
    data,
  } as unknown as Job
}

/** A lookup over `all`: the ids past `after`, at most `take`. */
function paged(all: readonly string[]) {
  return vi.fn(async (_first: unknown, page: WorkspacePage) =>
    all
      .filter((id) => page.after === null || id > page.after)
      .slice(0, page.take)
  )
}

function setup({
  stale = [] as string[],
  expired = [] as string[],
  sweep = async (_workspaceId: string) => 1,
  prune = async (_workspaceId: string, _now: Date, batchSize: number) =>
    batchSize - 1,
  pruneAuth = async (_now: Date, _batchSize: number) => 0,
} = {}) {
  /** The Workspace whose scope each delete ran in. */
  const prunedIn: (string | undefined)[] = []
  const workspaces = {
    workspacesWithStaleReplies: paged(stale),
    workspacesWithExpiredKeys: paged(expired),
  }
  const stuckReplies = { sweep: vi.fn(sweep) }
  const idempotency = {
    pruneExpired: vi.fn(
      async (workspaceId: string, now: Date, batchSize: number) => {
        prunedIn.push(TenantStorage.current()?.workspaceId)
        return prune(workspaceId, now, batchSize)
      }
    ),
  }
  /** The scope each auth prune ran in: `undefined` is none. */
  const authPrunedIn: (string | undefined)[] = []
  const auth = {
    pruneExpired: vi.fn(async (now: Date, batchSize: number) => {
      authPrunedIn.push(TenantStorage.current()?.workspaceId)
      return pruneAuth(now, batchSize)
    }),
  }
  /** How many transactions the scopes opened. */
  const transaction = vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
    fn({ execute: vi.fn() })
  )
  const scopes = new TenantScopes({ transaction } as never)
  const processor = new MaintenanceProcessor(
    scopes,
    workspaces as unknown as MaintenanceRepository,
    stuckReplies as unknown as StuckRepliesService,
    idempotency as unknown as IdempotencyRepository,
    auth as unknown as AuthRepository
  )
  return {
    processor,
    workspaces,
    stuckReplies,
    idempotency,
    prunedIn,
    auth,
    authPrunedIn,
    transaction,
  }
}

beforeEach(() => {
  for (const level of ["log", "warn", "error", "debug"] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe("MaintenanceProcessor", () => {
  describe("sweep-stuck-replies", () => {
    it("sweeps each Workspace the lookup returns, once, and reports how many replies were settled", async () => {
      const stale = workspaceIds(3)
      const { processor, workspaces, stuckReplies } = setup({
        stale,
        sweep: async (workspaceId) => (workspaceId === stale[1] ? 2 : 0),
      })

      await expect(
        processor.process(aJob(SWEEP_STUCK_REPLIES_JOB))
      ).resolves.toEqual({ items: 2 })

      // The page of three, then the empty one past it that ends the walk.
      expect(workspaces.workspacesWithStaleReplies.mock.calls).toEqual([
        [chatConfig.sweep.staleAfterMs, { after: null, take: PAGE }],
        [chatConfig.sweep.staleAfterMs, { after: stale[2], take: PAGE }],
      ])
      expect(stuckReplies.sweep.mock.calls).toEqual(stale.map((id) => [id]))
    })

    it("pages through the Workspaces by the last id seen until a page comes back empty", async () => {
      const stale = workspaceIds(PAGE * 2 + 1)
      const { processor, workspaces, stuckReplies } = setup({ stale })

      await expect(
        processor.process(aJob(SWEEP_STUCK_REPLIES_JOB))
      ).resolves.toEqual({ items: stale.length })

      expect(
        workspaces.workspacesWithStaleReplies.mock.calls.map(([, page]) => page)
      ).toEqual([
        { after: null, take: PAGE },
        { after: stale[PAGE - 1], take: PAGE },
        { after: stale[PAGE * 2 - 1], take: PAGE },
        { after: stale[PAGE * 2], take: PAGE },
      ])
      expect(stuckReplies.sweep).toHaveBeenCalledTimes(stale.length)
    })

    it("walks on past a page the lookup capped below what it was asked for", async () => {
      const stale = workspaceIds(7)
      const { processor, workspaces, stuckReplies } = setup({ stale })
      // The lookup's own cap, were `workspacePage` ever raised above it.
      workspaces.workspacesWithStaleReplies.mockImplementation(
        async (_ms: unknown, page: WorkspacePage) =>
          stale
            .filter((id) => page.after === null || id > page.after)
            .slice(0, 3)
      )

      await expect(
        processor.process(aJob(SWEEP_STUCK_REPLIES_JOB))
      ).resolves.toEqual({ items: stale.length })

      expect(stuckReplies.sweep.mock.calls).toEqual(stale.map((id) => [id]))
    })

    it("asks once more after a full last page, and stops on the empty one", async () => {
      const stale = workspaceIds(PAGE)
      const { processor, workspaces } = setup({ stale })

      await processor.process(aJob(SWEEP_STUCK_REPLIES_JOB))

      expect(workspaces.workspacesWithStaleReplies).toHaveBeenCalledTimes(2)
    })

    it("passes over a Workspace whose sweep fails, sweeps the rest, and then fails the run", async () => {
      const stale = workspaceIds(3)
      const broken = new Error("statement timeout")
      const { processor, stuckReplies } = setup({
        stale,
        sweep: async (workspaceId) => {
          if (workspaceId === stale[0]) throw broken
          return 1
        },
      })

      const run = processor.process(aJob(SWEEP_STUCK_REPLIES_JOB))

      await expect(run).rejects.toBeInstanceOf(MaintenanceIncompleteError)
      await expect(run).rejects.toThrow(
        "sweep-stuck-replies failed in 1 of 3 Workspaces."
      )
      await expect(run).rejects.not.toBeInstanceOf(UnrecoverableError)
      expect(stuckReplies.sweep.mock.calls).toEqual(stale.map((id) => [id]))
      expect(Logger.prototype.warn).toHaveBeenCalledExactlyOnceWith(
        { workspace_id: stale[0], err: broken },
        "a workspace's clean-up failed"
      )
    })

    it("does nothing when no Workspace holds a stale reply", async () => {
      const { processor, stuckReplies } = setup()

      await expect(
        processor.process(aJob(SWEEP_STUCK_REPLIES_JOB))
      ).resolves.toEqual({ items: 0 })

      expect(stuckReplies.sweep).not.toHaveBeenCalled()
    })
  })

  describe("prune-idempotency-keys", () => {
    const { batchSize, maxBatches } = apiConfig.idempotencyPrune

    it("prunes each Workspace in that Workspace's own scope, by one clock for the whole run", async () => {
      vi.useFakeTimers({ now: new Date("2026-12-30T09:00:00.000Z") })
      const expired = workspaceIds(3)
      const { processor, workspaces, idempotency, prunedIn } = setup({
        expired,
        prune: async () => 4,
      })

      await expect(
        processor.process(aJob(PRUNE_IDEMPOTENCY_KEYS_JOB))
      ).resolves.toEqual({ items: 12 })

      const now = new Date("2026-12-30T09:00:00.000Z")
      expect(workspaces.workspacesWithExpiredKeys.mock.calls).toEqual([
        [now, { after: null, take: PAGE }],
        [now, { after: expired[2], take: PAGE }],
      ])
      expect(idempotency.pruneExpired.mock.calls).toEqual(
        expired.map((id) => [id, now, batchSize])
      )
      // Each delete named the Workspace whose scope it ran in, and no other.
      expect(prunedIn).toEqual(expired)
    })

    it("deletes a Workspace's backlog a batch a transaction, until a batch comes back short", async () => {
      const [workspace] = workspaceIds(1)
      const batches = [batchSize, batchSize, 7]
      const { processor, idempotency, prunedIn } = setup({
        expired: [workspace!],
        prune: async () => batches.shift() ?? 0,
      })

      await expect(
        processor.process(aJob(PRUNE_IDEMPOTENCY_KEYS_JOB))
      ).resolves.toEqual({ items: batchSize * 2 + 7 })

      expect(idempotency.pruneExpired).toHaveBeenCalledTimes(3)
      expect(prunedIn).toEqual([workspace, workspace, workspace])
    })

    it("gives one Workspace no more than its share of a run, and leaves the rest for the next", async () => {
      const expired = workspaceIds(2)
      const { processor, idempotency } = setup({
        expired,
        prune: async (workspaceId) =>
          workspaceId === expired[0] ? batchSize : 0,
      })

      await expect(
        processor.process(aJob(PRUNE_IDEMPOTENCY_KEYS_JOB))
      ).resolves.toEqual({ items: batchSize * maxBatches })

      expect(
        idempotency.pruneExpired.mock.calls.filter(([id]) => id === expired[0])
      ).toHaveLength(maxBatches)
      // The Workspace behind it still had its turn.
      expect(
        idempotency.pruneExpired.mock.calls.filter(([id]) => id === expired[1])
      ).toHaveLength(1)
    })

    it("passes over a Workspace whose prune fails, prunes the rest, and then fails the run", async () => {
      const expired = workspaceIds(2)
      const { processor, idempotency } = setup({
        expired,
        prune: async (workspaceId) => {
          if (workspaceId === expired[0]) throw new Error("deadlock detected")
          return 3
        },
      })

      await expect(
        processor.process(aJob(PRUNE_IDEMPOTENCY_KEYS_JOB))
      ).rejects.toThrow("prune-idempotency-keys failed in 1 of 2 Workspaces.")

      expect(idempotency.pruneExpired.mock.calls.map(([id]) => id)).toEqual(
        expired
      )
    })
  })

  describe("prune-auth-records", () => {
    const { batchSize, maxBatches } = authConfig.prune

    it("prunes through the auth repository, by one clock, and reports how many rows went", async () => {
      vi.useFakeTimers({ now: new Date("2026-12-30T09:00:00.000Z") })
      const { processor, auth } = setup({ pruneAuth: async () => 12 })

      await expect(
        processor.process(aJob(PRUNE_AUTH_RECORDS_JOB))
      ).resolves.toEqual({ items: 12 })

      expect(auth.pruneExpired).toHaveBeenCalledExactlyOnceWith(
        new Date("2026-12-30T09:00:00.000Z"),
        batchSize
      )
    })

    it("opens no tenant scope and asks no lookup: the rows belong to no Workspace", async () => {
      const { processor, workspaces, authPrunedIn, transaction, idempotency } =
        setup({ pruneAuth: async () => 3 })

      await processor.process(aJob(PRUNE_AUTH_RECORDS_JOB))

      expect(authPrunedIn).toEqual([undefined])
      expect(transaction).not.toHaveBeenCalled()
      expect(workspaces.workspacesWithStaleReplies).not.toHaveBeenCalled()
      expect(workspaces.workspacesWithExpiredKeys).not.toHaveBeenCalled()
      expect(idempotency.pruneExpired).not.toHaveBeenCalled()
    })

    it("makes another pass while a table may still hold a full batch, by the same clock", async () => {
      // Four tables, each up to `batchSize` a pass: a pass that removed
      // fewer than one batch in all left no table with a full one.
      const passes = [batchSize * 4, batchSize, batchSize - 1]
      const { processor, auth } = setup({
        pruneAuth: async () => passes.shift() ?? 0,
      })

      await expect(
        processor.process(aJob(PRUNE_AUTH_RECORDS_JOB))
      ).resolves.toEqual({ items: batchSize * 6 - 1 })

      expect(auth.pruneExpired).toHaveBeenCalledTimes(3)
      const clocks = auth.pruneExpired.mock.calls.map(([now]) => now.getTime())
      expect(new Set(clocks).size).toBe(1)
    })

    it("stops at its share of a run, and leaves the rest for the next", async () => {
      const { processor, auth } = setup({ pruneAuth: async () => batchSize })

      await expect(
        processor.process(aJob(PRUNE_AUTH_RECORDS_JOB))
      ).resolves.toEqual({ items: batchSize * maxBatches })

      expect(auth.pruneExpired).toHaveBeenCalledTimes(maxBatches)
    })

    it("fails the run when the prune fails, without retrying it as unrecoverable", async () => {
      const { processor } = setup({
        pruneAuth: async () => {
          throw new Error("connection terminated")
        },
      })

      const run = processor.process(aJob(PRUNE_AUTH_RECORDS_JOB))

      await expect(run).rejects.toThrow("connection terminated")
      await expect(run).rejects.not.toBeInstanceOf(UnrecoverableError)
    })
  })

  it("refuses a job it does not know before it touches the database", async () => {
    const { processor, workspaces, auth } = setup()

    await expect(processor.process(aJob("no-such-job"))).rejects.toBeInstanceOf(
      UnknownJobError
    )

    expect(workspaces.workspacesWithStaleReplies).not.toHaveBeenCalled()
    expect(workspaces.workspacesWithExpiredKeys).not.toHaveBeenCalled()
    expect(auth.pruneExpired).not.toHaveBeenCalled()
  })

  it.each([
    SWEEP_STUCK_REPLIES_JOB,
    PRUNE_IDEMPOTENCY_KEYS_JOB,
    PRUNE_AUTH_RECORDS_JOB,
  ])("discards a %s job whose payload it cannot read", async (name) => {
    const { processor, workspaces, auth } = setup()

    await expect(
      processor.process(aJob(name, { requestId: 7 }))
    ).rejects.toBeInstanceOf(UnrecoverableError)

    expect(workspaces.workspacesWithStaleReplies).not.toHaveBeenCalled()
    expect(workspaces.workspacesWithExpiredKeys).not.toHaveBeenCalled()
    expect(auth.pruneExpired).not.toHaveBeenCalled()
  })
})
