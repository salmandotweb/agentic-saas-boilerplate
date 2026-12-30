import { Logger } from "@nestjs/common"
import type { Request, Response } from "express"

import type { CursorCodec } from "../../common/http/cursor.js"
import {
  ProblemException,
  Problems,
} from "../../common/problems/problem.exception.js"
import { TenantScopes } from "../../common/tenant/tenant-scopes.js"
import { TenantStorage } from "../../common/tenant/tenant.storage.js"
import type { WorkspaceContext } from "../../common/tenant/workspace-context.js"
import { queueConfig } from "../../queue/queue.config.js"
import { QUEUES } from "../../queue/queue.constants.js"
import { requestContextMiddleware } from "../../telemetry/log-context.js"
import { getRequestId } from "../../telemetry/request-id.middleware.js"
import type { WorkspacesService } from "../workspaces/workspaces.service.js"
import { aiConfig } from "./ai.config.js"
import type {
  AiGenerationRow,
  AiGenerationsRepository,
} from "./ai-generations.repository.js"
import { type AiQueue, AiGenerationsService } from "./ai-generations.service.js"
import { GENERATION_FAILURES } from "./core/generation.js"
import { GENERATE_JOB } from "./generate.job.js"
import type { ProviderAvailability } from "./provider-availability.js"

/**
 * `AiGenerationsService` over its boundaries: the repository, the Workspace's
 * permission and plan checks, the provider signal and the `ai` queue are
 * mocked, and the tenant scope is opened on a stub transaction, as
 * `TenantScopes`' own spec does, so a job is seen reaching the queue only
 * once the scope commits (architecture 06 § Invariants). Where the month
 * starts is the database's to say, on the clock the row is stamped with:
 * `test/ai-generations.e2e-spec.ts` holds the count to it.
 */

const WORKSPACE = "01990000-0000-7000-8000-000000000010"
const USER = "01990000-0000-7000-8000-000000000011"
const GENERATION = "01990000-0000-7000-8000-000000000012"

const member: WorkspaceContext = {
  requestId: "req_test",
  actor: { kind: "user", userId: USER, sessionId: "session" },
  workspaceId: WORKSPACE,
  role: "member",
}

function aRow(overrides: Partial<AiGenerationRow> = {}): AiGenerationRow {
  return {
    id: GENERATION,
    workspaceId: WORKSPACE,
    createdBy: USER,
    model: aiConfig.defaultModel,
    prompt: "Draft a welcome email.",
    output: null,
    state: "queued",
    failure: null,
    inputTokens: null,
    outputTokens: null,
    createdAt: new Date("2026-09-28T10:00:00.000Z"),
    completedAt: null,
    ...overrides,
  }
}

function setup({ configured = true } = {}) {
  /** The Workspace of the scope each `failUnstarted` ran in. */
  const failedIn: (string | undefined)[] = []
  const repository = {
    insert: vi.fn(async (values: Partial<AiGenerationRow>) =>
      aRow({ ...values })
    ),
    findInWorkspace: vi.fn(async (): Promise<AiGenerationRow | null> => null),
    listForWorkspace: vi.fn(async () => []),
    countStartedThisMonth: vi.fn(async () => 7),
    failUnstarted: vi.fn(async (): Promise<AiGenerationRow | null> => {
      failedIn.push(TenantStorage.current()?.workspaceId)
      return aRow({ state: "failed", failure: GENERATION_FAILURES.notStarted })
    }),
  }
  const workspaces = {
    requirePermission: vi.fn(async () => "member"),
    assertWithinPlan: vi.fn(
      async (
        _workspaceId: string,
        _key: string,
        count: () => Promise<number>
      ) => {
        await count()
      }
    ),
  }
  const providers = { isConfigured: vi.fn(() => configured) }
  const cursors = {
    read: vi.fn(
      async (
        _scope: unknown,
        _page: unknown,
        fetch: (keyset: unknown) => Promise<unknown[]>
      ) => ({
        rows: await fetch({ after: undefined, take: 26 }),
        nextCursor: null,
      })
    ),
  }
  const add = vi.fn(async () => undefined)
  const scopes = new TenantScopes({
    transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ execute: vi.fn() }),
  } as never)
  const service = new AiGenerationsService(
    repository as unknown as AiGenerationsRepository,
    workspaces as unknown as WorkspacesService,
    providers as unknown as ProviderAvailability,
    cursors as unknown as CursorCodec,
    scopes,
    { add } as unknown as AiQueue
  )
  return {
    service,
    repository,
    workspaces,
    providers,
    cursors,
    add,
    scopes,
    failedIn,
  }
}

/** Runs `fn` as a request would, inside the request's log context. */
async function inRequest<T>(fn: () => Promise<T>): Promise<string> {
  const request = {} as Request
  await new Promise<void>((resolve, reject) => {
    requestContextMiddleware(request, {} as Response, () => {
      fn().then(() => resolve(), reject)
    })
  })
  return getRequestId(request)
}

describe("AiGenerationsService.create", () => {
  it("writes a queued generation and queues its job once the scope commits", async () => {
    const { service, repository, workspaces, add, scopes } = setup()
    let queuedInside = -1

    const requestId = await inRequest(() =>
      scopes.run({ workspaceId: WORKSPACE }, async () => {
        const created = await service.create(member, {
          prompt: "Draft a welcome email.",
        })
        queuedInside = add.mock.calls.length
        expect(created).toMatchObject({ id: GENERATION, state: "queued" })
      })
    )

    expect(workspaces.requirePermission).toHaveBeenCalledWith(
      WORKSPACE,
      USER,
      "ai:generate"
    )
    expect(repository.insert).toHaveBeenCalledWith({
      workspaceId: WORKSPACE,
      createdBy: USER,
      model: aiConfig.defaultModel,
      prompt: "Draft a welcome email.",
      state: "queued",
    })
    expect(queuedInside).toBe(0)
    expect(add).toHaveBeenCalledTimes(1)
    expect(add).toHaveBeenCalledWith(
      GENERATE_JOB,
      { workspaceId: WORKSPACE, generationId: GENERATION, requestId },
      { ...queueConfig.jobOptions[QUEUES.AI], jobId: `generate/${GENERATION}` }
    )
  })

  it("runs the model the request names", async () => {
    const { service, repository, providers, scopes } = setup()

    await scopes.run({ workspaceId: WORKSPACE }, () =>
      service.create(member, { prompt: "Hi", model: "openai:gpt-6.2-sol" })
    )

    expect(providers.isConfigured).toHaveBeenCalledWith("openai")
    expect(repository.insert).toHaveBeenCalledWith(
      expect.objectContaining({ model: "openai:gpt-6.2-sol" })
    )
  })

  it("counts this workspace's month under the plan's lock, handing the count no clock of its own", async () => {
    const { service, repository, workspaces, scopes } = setup()

    await scopes.run({ workspaceId: WORKSPACE }, () =>
      service.create(member, { prompt: "Hi" })
    )

    expect(workspaces.assertWithinPlan).toHaveBeenCalledWith(
      WORKSPACE,
      "generationsPerMonth",
      expect.any(Function)
    )
    // The Workspace alone: the month is the transaction's, whose clock also
    // stamps the new row, never this process's.
    expect(repository.countStartedThisMonth.mock.calls).toEqual([[WORKSPACE]])
  })

  it("refuses a model whose provider this deployment has not configured, before anything is counted or written", async () => {
    const { service, repository, workspaces, add, scopes } = setup({
      configured: false,
    })

    const refusal = scopes.run({ workspaceId: WORKSPACE }, () =>
      service.create(member, { prompt: "Hi" })
    )

    await expect(refusal).rejects.toBeInstanceOf(ProblemException)
    await expect(refusal).rejects.toMatchObject({
      code: "provider_unavailable",
    })
    expect(workspaces.assertWithinPlan).not.toHaveBeenCalled()
    expect(repository.insert).not.toHaveBeenCalled()
    expect(add).not.toHaveBeenCalled()
  })

  it("writes and queues nothing once the month's allowance is used up", async () => {
    const { service, repository, workspaces, add, scopes } = setup()
    workspaces.assertWithinPlan.mockRejectedValueOnce(
      Problems.planLimit(
        { key: "generationsPerMonth", value: 50 },
        50,
        "pro",
        "The Free plan includes 50 AI generations a month, and this workspace has used 50 this month. Upgrade to Pro for more."
      )
    )

    await expect(
      scopes.run({ workspaceId: WORKSPACE }, () =>
        service.create(member, { prompt: "Hi" })
      )
    ).rejects.toMatchObject({ code: "plan_limit_reached" })
    expect(repository.insert).not.toHaveBeenCalled()
    expect(add).not.toHaveBeenCalled()
  })

  it("queues nothing when the request's transaction rolls back", async () => {
    const { service, add } = setup()
    const failing = new TenantScopes({
      transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
        await fn({ execute: vi.fn() })
        throw new Error("commit failed")
      },
    } as never)

    await expect(
      failing.run({ workspaceId: WORKSPACE }, () =>
        service.create(member, { prompt: "Hi" })
      )
    ).rejects.toThrow("commit failed")
    expect(add).not.toHaveBeenCalled()
  })

  it("stops at the caller's permission, read again inside the transaction", async () => {
    const { service, repository, workspaces, scopes } = setup()
    workspaces.requirePermission.mockRejectedValueOnce(
      Problems.forbidden("Your role changed.")
    )

    await expect(
      scopes.run({ workspaceId: WORKSPACE }, () =>
        service.create({ ...member, role: "viewer" }, { prompt: "Hi" })
      )
    ).rejects.toMatchObject({ code: "forbidden" })
    expect(repository.insert).not.toHaveBeenCalled()
  })

  it("refuses a service token, which no AI route admits", async () => {
    const { service, repository, workspaces } = setup()

    await expect(
      service.create(
        {
          ...member,
          actor: {
            kind: "service_token",
            tokenId: "token",
            workspaceId: WORKSPACE,
            scopes: ["projects:write"],
          },
        },
        { prompt: "Hi" }
      )
    ).rejects.toMatchObject({ code: "forbidden" })
    expect(workspaces.requirePermission).not.toHaveBeenCalled()
    expect(repository.insert).not.toHaveBeenCalled()
  })
})

describe("a generation whose job cannot be queued", () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("is failed in a short scope of its own, in words the reader can act on, and the lost enqueue is reported", async () => {
    const { service, repository, add, scopes, failedIn } = setup()
    const lost = new Error("queue unavailable")
    add.mockRejectedValueOnce(lost)

    const created = await scopes.run({ workspaceId: WORKSPACE }, () =>
      service.create(member, { prompt: "Draft a welcome email." })
    )

    // The row committed before the enqueue, so the request's answer stands;
    // the reader's next read finds it failed rather than queued forever.
    expect(created).toMatchObject({ id: GENERATION, state: "queued" })
    expect(repository.failUnstarted).toHaveBeenCalledWith(
      WORKSPACE,
      GENERATION,
      GENERATION_FAILURES.notStarted
    )
    // A scope of its own, opened once the request's had committed.
    expect(failedIn).toEqual([WORKSPACE])
    expect(Logger.prototype.error).toHaveBeenCalledWith(
      expect.objectContaining({ workspace_id: WORKSPACE, err: lost }),
      "after-commit callback failed"
    )
  })

  it("fails nothing when the job is queued", async () => {
    const { service, repository, add, scopes } = setup()

    await scopes.run({ workspaceId: WORKSPACE }, () =>
      service.create(member, { prompt: "Hi" })
    )

    expect(add).toHaveBeenCalledTimes(1)
    expect(repository.failUnstarted).not.toHaveBeenCalled()
  })

  it("still reports the lost enqueue when failing the generation fails too", async () => {
    const { service, repository, add, scopes } = setup()
    const lost = new Error("queue unavailable")
    const down = new Error("database unavailable")
    add.mockRejectedValueOnce(lost)
    repository.failUnstarted.mockRejectedValueOnce(down)

    const created = await scopes.run({ workspaceId: WORKSPACE }, () =>
      service.create(member, { prompt: "Hi" })
    )

    expect(created).toMatchObject({ id: GENERATION })
    expect(Logger.prototype.error).toHaveBeenCalledWith(
      expect.objectContaining({
        workspace_id: WORKSPACE,
        generation_id: GENERATION,
        err: down,
      }),
      "a generation whose job was lost could not be failed"
    )
    expect(Logger.prototype.error).toHaveBeenCalledWith(
      expect.objectContaining({ err: lost }),
      "after-commit callback failed"
    )
  })
})

describe("AiGenerationsService reads", () => {
  it("lists the workspace's generations newest first, under a cursor of their own", async () => {
    const { service, repository, workspaces, cursors } = setup()
    repository.listForWorkspace.mockResolvedValueOnce([
      { ...aRow(), cursorAt: "2026-09-28T10:00:00.000000Z" },
    ] as never)

    const page = await service.list(member, { limit: 25 })

    expect(workspaces.requirePermission).toHaveBeenCalledWith(
      WORKSPACE,
      USER,
      "workspace:read"
    )
    expect(cursors.read).toHaveBeenCalledWith(
      ["ai_generations", WORKSPACE],
      { limit: 25 },
      expect.any(Function),
      expect.any(Function)
    )
    expect(repository.listForWorkspace).toHaveBeenCalledWith(WORKSPACE, {
      after: undefined,
      take: 26,
    })
    expect(page.items.map((item) => item.id)).toEqual([GENERATION])
    expect(page.nextCursor).toBeNull()
  })

  it("reads one generation in the caller's workspace, and 404s one it cannot find", async () => {
    const { service, repository } = setup()
    repository.findInWorkspace.mockResolvedValueOnce(
      aRow({ state: "succeeded", output: "Welcome aboard." })
    )

    await expect(service.get(member, GENERATION)).resolves.toMatchObject({
      id: GENERATION,
      state: "succeeded",
      output: "Welcome aboard.",
    })
    expect(repository.findInWorkspace).toHaveBeenCalledWith(
      WORKSPACE,
      GENERATION
    )
    await expect(service.get(member, GENERATION)).rejects.toMatchObject({
      code: "not_found",
    })
  })
})
