import { Logger } from "@nestjs/common"

import { TenantScopes } from "../../common/tenant/tenant-scopes.js"
import { TenantStorage } from "../../common/tenant/tenant.storage.js"
import type { MessageRow } from "../../database/schema/index.js"
import { chatConfig } from "./chat.config.js"
import { REPLY_FAILURES, UNFINISHED_TOOL_CALL } from "./core/reply-outcome.js"
import type { MessageChunksRepository } from "./message-chunks.repository.js"
import type { MessagesRepository } from "./messages.repository.js"
import type { ChatQueue } from "./messages.service.js"
import { StuckRepliesService } from "./stuck-replies.service.js"

/**
 * `StuckRepliesService` with its repositories and the `chat` queue mocked at
 * their boundary: which replies it settles and which it leaves, what a
 * settlement writes, and that every statement runs in the scope of the
 * Workspace it was asked to sweep while the queue is read outside any.
 * `test/maintenance.e2e-spec.ts` runs it against the database and BullMQ.
 */

const WORKSPACE = "01990000-0000-7000-8000-0000000000a0"
const REPLY = "01990000-0000-7000-8000-0000000000a1"
const OTHER_REPLY = "01990000-0000-7000-8000-0000000000a2"

function aReply(state: MessageRow["state"], id = REPLY): MessageRow {
  return { id, workspaceId: WORKSPACE, state } as MessageRow
}

function setup({
  stale = [REPLY],
  jobStates = {} as Record<string, string>,
  held = { [REPLY]: aReply("streaming") } as Record<string, MessageRow | null>,
  left = [] as { kind: string; payload: unknown }[],
  writtenLately = false,
} = {}) {
  /** What ran, and in whose scope: `undefined` is outside any. */
  const steps: string[] = []
  const step = (name: string) => {
    steps.push(`${name}:${TenantStorage.current()?.workspaceId}`)
  }
  const messages = {
    listStaleInFlight: vi.fn(
      async (
        _workspace: string,
        _staleAfterMs: number,
        page: { after: string | null; take: number }
      ) => {
        step("list")
        return stale
          .filter((id) => page.after === null || id > page.after)
          .slice(0, page.take)
      }
    ),
    lockStaleInFlight: vi.fn(async (_workspace: string, id: string) => {
      step("lock")
      return held[id] ?? null
    }),
    settle: vi.fn(async (_workspace: string, id: string, outcome: object) => {
      step("settle")
      return { ...aReply("failed", id), ...outcome }
    }),
    settleQueued: vi.fn(async (_workspace: string, id: string) => {
      step("settle-queued")
      return aReply("failed", id)
    }),
  }
  const chunks = {
    writtenWithin: vi.fn(async () => {
      step("written-lately")
      return writtenLately
    }),
    listForMessage: vi.fn(async () => {
      step("list-chunks")
      return left
    }),
    deleteForMessage: vi.fn(async () => {
      step("delete-chunks")
    }),
  }
  const queue = {
    getJobState: vi.fn(async (jobId: string) => {
      step("job-state")
      return jobStates[jobId] ?? "unknown"
    }),
  }
  const scopes = new TenantScopes({
    transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ execute: vi.fn() }),
  } as never)
  const service = new StuckRepliesService(
    scopes,
    messages as unknown as MessagesRepository,
    chunks as unknown as MessageChunksRepository,
    queue as unknown as ChatQueue
  )
  return { service, messages, chunks, queue, steps }
}

beforeEach(() => {
  for (const level of ["log", "warn", "error", "debug"] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("StuckRepliesService", () => {
  it("settles a streaming reply whose job has failed: failed, with what its stream held, its events deleted", async () => {
    const { service, messages, chunks, queue, steps } = setup({
      jobStates: { [`reply/${REPLY}`]: "failed" },
      left: [
        { kind: "text", payload: { delta: "Two are " } },
        { kind: "text", payload: { delta: "active." } },
        {
          kind: "tool_call",
          payload: {
            id: "call-1",
            name: "list_projects",
            title: "Looked up projects",
            input: {},
          },
        },
      ],
    })

    await expect(service.sweep(WORKSPACE)).resolves.toBe(1)

    expect(messages.listStaleInFlight).toHaveBeenCalledExactlyOnceWith(
      WORKSPACE,
      chatConfig.sweep.staleAfterMs,
      { after: null, take: chatConfig.sweep.batch }
    )
    expect(queue.getJobState).toHaveBeenCalledExactlyOnceWith(`reply/${REPLY}`)
    expect(messages.lockStaleInFlight).toHaveBeenCalledExactlyOnceWith(
      WORKSPACE,
      REPLY,
      chatConfig.sweep.staleAfterMs
    )
    expect(messages.settle).toHaveBeenCalledExactlyOnceWith(WORKSPACE, REPLY, {
      state: "failed",
      parts: [
        { type: "text", text: "Two are active." },
        expect.objectContaining({
          type: "tool_call",
          id: "call-1",
          state: "failed",
          summary: UNFINISHED_TOOL_CALL,
        }),
      ],
      failure: REPLY_FAILURES.interrupted,
      inputTokens: null,
      outputTokens: null,
    })
    expect(chunks.deleteForMessage).toHaveBeenCalledExactlyOnceWith(
      WORKSPACE,
      REPLY
    )
    expect(chunks.writtenWithin).toHaveBeenCalledExactlyOnceWith(
      WORKSPACE,
      REPLY,
      chatConfig.sweep.quietMs
    )
    // The listing in one scope of the Workspace, the queue read outside any,
    // and the hold, the checks, the settlement and the clearing in one more.
    expect(steps).toEqual([
      `list:${WORKSPACE}`,
      "job-state:undefined",
      `lock:${WORKSPACE}`,
      `written-lately:${WORKSPACE}`,
      `list-chunks:${WORKSPACE}`,
      `settle:${WORKSPACE}`,
      `delete-chunks:${WORKSPACE}`,
    ])
  })

  it("settles a queued reply whose job never reached the queue, which has no stream to keep", async () => {
    const { service, messages, chunks } = setup({
      held: { [REPLY]: aReply("queued") },
    })

    await expect(service.sweep(WORKSPACE)).resolves.toBe(1)

    expect(messages.settleQueued).toHaveBeenCalledExactlyOnceWith(
      WORKSPACE,
      REPLY,
      "failed",
      REPLY_FAILURES.interrupted
    )
    expect(messages.settle).not.toHaveBeenCalled()
    expect(chunks.listForMessage).not.toHaveBeenCalled()
    expect(chunks.deleteForMessage).not.toHaveBeenCalled()
  })

  it.each(["completed", "failed", "unknown"])(
    "takes a reply whose job is %s for one nobody is writing",
    async (state) => {
      const { service, messages } = setup({
        jobStates: { [`reply/${REPLY}`]: state },
      })

      await expect(service.sweep(WORKSPACE)).resolves.toBe(1)

      expect(messages.settle).toHaveBeenCalledOnce()
    }
  )

  it.each([
    "active",
    "waiting",
    "delayed",
    "prioritized",
    "waiting-children",
    "a-state-bullmq-adds-later",
  ])(
    "leaves a reply whose job is %s alone, however long it has been in flight",
    async (state) => {
      const { service, messages, chunks } = setup({
        jobStates: { [`reply/${REPLY}`]: state },
      })

      await expect(service.sweep(WORKSPACE)).resolves.toBe(0)

      expect(messages.lockStaleInFlight).not.toHaveBeenCalled()
      expect(messages.settle).not.toHaveBeenCalled()
      expect(messages.settleQueued).not.toHaveBeenCalled()
      expect(chunks.deleteForMessage).not.toHaveBeenCalled()
    }
  )

  it("settles only the replies nobody is writing among a Workspace's stale ones", async () => {
    const { service, messages } = setup({
      stale: [REPLY, OTHER_REPLY],
      jobStates: {
        [`reply/${REPLY}`]: "active",
        [`reply/${OTHER_REPLY}`]: "failed",
      },
      held: { [OTHER_REPLY]: aReply("streaming", OTHER_REPLY) },
    })

    await expect(service.sweep(WORKSPACE)).resolves.toBe(1)

    expect(messages.settle).toHaveBeenCalledExactlyOnceWith(
      WORKSPACE,
      OTHER_REPLY,
      expect.objectContaining({ state: "failed" })
    )
  })

  it.each(["streaming", "queued"] as const)(
    "leaves a %s reply whose stream was written to lately, though its job is spent: its worker is still there",
    async (state) => {
      const { service, messages, chunks, steps } = setup({
        jobStates: { [`reply/${REPLY}`]: "failed" },
        held: { [REPLY]: aReply(state) },
        writtenLately: true,
      })

      await expect(service.sweep(WORKSPACE)).resolves.toBe(0)

      // Asked while the reply's row is held, so no event lands in between.
      expect(steps.slice(-2)).toEqual([
        `lock:${WORKSPACE}`,
        `written-lately:${WORKSPACE}`,
      ])
      expect(messages.settle).not.toHaveBeenCalled()
      expect(messages.settleQueued).not.toHaveBeenCalled()
      expect(chunks.listForMessage).not.toHaveBeenCalled()
      expect(chunks.deleteForMessage).not.toHaveBeenCalled()
      expect(Logger.prototype.warn).not.toHaveBeenCalled()
    }
  )

  it("looks at every stale reply, a page at a time, so the ones it leaves do not hide a dead one", async () => {
    const { batch } = chatConfig.sweep
    // More than a page of replies whose jobs are still waiting, then a dead one.
    const live = Array.from(
      { length: batch + 5 },
      (_, index) =>
        `01990000-0000-7000-8000-${String(index + 1).padStart(12, "0")}`
    )
    const dead = "01990000-0000-7000-8000-999999999999"
    const { service, messages, queue } = setup({
      stale: [...live, dead],
      jobStates: {
        ...Object.fromEntries(live.map((id) => [`reply/${id}`, "delayed"])),
        [`reply/${dead}`]: "failed",
      },
      held: { [dead]: aReply("streaming", dead) },
    })

    await expect(service.sweep(WORKSPACE)).resolves.toBe(1)

    expect(
      messages.listStaleInFlight.mock.calls.map(([, , page]) => page)
    ).toEqual([
      { after: null, take: batch },
      { after: live[batch - 1], take: batch },
    ])
    expect(queue.getJobState).toHaveBeenCalledTimes(live.length + 1)
    expect(messages.settle).toHaveBeenCalledExactlyOnceWith(
      WORKSPACE,
      dead,
      expect.objectContaining({ state: "failed" })
    )
  })

  it("changes nothing for a reply that settled between the listing and the hold", async () => {
    const { service, messages, chunks } = setup({ held: { [REPLY]: null } })

    await expect(service.sweep(WORKSPACE)).resolves.toBe(0)

    expect(messages.lockStaleInFlight).toHaveBeenCalledOnce()
    expect(messages.settle).not.toHaveBeenCalled()
    expect(messages.settleQueued).not.toHaveBeenCalled()
    expect(chunks.deleteForMessage).not.toHaveBeenCalled()
  })

  it("reads no queue and opens one scope for a Workspace with nothing stale", async () => {
    const { service, queue, steps } = setup({ stale: [] })

    await expect(service.sweep(WORKSPACE)).resolves.toBe(0)

    expect(queue.getJobState).not.toHaveBeenCalled()
    expect(steps).toEqual([`list:${WORKSPACE}`])
  })

  it("logs each settlement by its ids and states, never a message's text", async () => {
    const { service } = setup({
      jobStates: { [`reply/${REPLY}`]: "failed" },
      left: [{ kind: "text", payload: { delta: "A secret plan." } }],
    })

    await service.sweep(WORKSPACE)

    expect(Logger.prototype.warn).toHaveBeenCalledExactlyOnceWith(
      {
        workspace_id: WORKSPACE,
        message_id: REPLY,
        reply_state: "streaming",
        reply_job_state: "failed",
      },
      "a reply nobody was writing was settled"
    )
  })
})
