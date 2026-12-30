import { Logger } from "@nestjs/common"
import { DelayedError, type Job, UnrecoverableError } from "bullmq"

import { TenantScopes } from "../../common/tenant/tenant-scopes.js"
import { TenantStorage } from "../../common/tenant/tenant.storage.js"
import type { MessageRow } from "../../database/schema/index.js"
import type { JobResult } from "../../queue/run-job.js"
import { UnknownJobError } from "../../queue/run-job.js"
import type {
  AiProvider,
  ProviderEvent,
  ProviderRequest,
} from "../ai/core/providers/ai-provider.js"
import { AiProviderRegistry } from "../ai/core/providers/ai-provider-registry.js"
import { ProviderError } from "../ai/core/providers/provider-error.js"
import { StubProvider, type StubTurn } from "../ai/core/providers/stub.js"
import { chatConfig } from "./chat.config.js"
import { ChatProcessor } from "./chat.processor.js"
import { REPLY_FAILURES, UNFINISHED_TOOL_CALL } from "./core/reply-outcome.js"
import type { WrittenChunk } from "./core/reply-writer.js"
import type { MessageChunksRepository } from "./message-chunks.repository.js"
import type { MessagesRepository } from "./messages.repository.js"
import { REPLY_JOB, type ReplyJobData } from "./reply.job.js"
import type { ChatToolRegistry } from "./tools/tool-registry.js"

/**
 * `ChatProcessor` with the `StubProvider` on a script for a model (ADR-010,
 * ADR-014): the claim and the settlement each in a short tenant scope, opened
 * on a stub transaction as `TenantScopes`' own spec does; the model and tool
 * loop between them outside any scope; the stream's events written in short
 * scopes as it goes; and a failure turned into the queue's answer — a retry
 * only while nothing has been written, a settled `failed` reply otherwise.
 * The repositories and the tool registry are mocked at their boundary;
 * `test/chat-messages.e2e-spec.ts` runs the same job against the database.
 */

const WORKSPACE = "01990000-0000-7000-8000-000000000080"
const USER = "01990000-0000-7000-8000-000000000081"
const CONVERSATION = "01990000-0000-7000-8000-000000000082"
const MESSAGE = "01990000-0000-7000-8000-000000000083"
const REPLY = "01990000-0000-7000-8000-000000000084"
const TOKEN = "worker-lock-token"

type TestJob = Job<ReplyJobData, JobResult, string> & {
  moveToDelayed: ReturnType<typeof vi.fn>
}

function aJob(
  overrides: { attemptsMade?: number; data?: unknown; name?: string } = {}
): TestJob {
  return {
    id: `reply/${REPLY}`,
    name: overrides.name ?? REPLY_JOB,
    queueName: "chat",
    attemptsMade: overrides.attemptsMade ?? 0,
    opts: { attempts: 3 },
    data: overrides.data ?? { workspaceId: WORKSPACE, messageId: REPLY },
    moveToDelayed: vi.fn(async () => undefined),
  } as unknown as TestJob
}

function aMessage(overrides: Partial<MessageRow> = {}): MessageRow {
  return {
    id: MESSAGE,
    workspaceId: WORKSPACE,
    conversationId: CONVERSATION,
    role: "user",
    state: "completed",
    parts: [{ type: "text", text: "Which projects are active?" }],
    model: null,
    failure: null,
    inputTokens: null,
    outputTokens: null,
    replyTo: null,
    createdBy: USER,
    cancelRequestedAt: null,
    supersededAt: null,
    createdAt: new Date("2026-09-28T10:00:00.000Z"),
    completedAt: new Date("2026-09-28T10:00:00.000Z"),
    ...overrides,
  }
}

function aReply(overrides: Partial<MessageRow> = {}): MessageRow {
  return aMessage({
    id: REPLY,
    role: "assistant",
    state: "streaming",
    parts: [],
    model: "anthropic:claude-opus-5-6",
    replyTo: MESSAGE,
    completedAt: null,
    ...overrides,
  })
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
      calls.push({
        request: structuredClone(request),
        inScope: TenantStorage.current() !== undefined,
      })
      return inner.run(request, signal)
    },
  }
  return { provider, calls }
}

/** The stub model on `turns`, observed. */
function scripted(turns: readonly StubTurn[]) {
  return observed(new StubProvider("anthropic", { tokenCount: 10, turns }))
}

/** A provider whose every call fails with `error`, as an adapter throws it. */
function failing(error: ProviderError) {
  return observed({
    key: "anthropic",
    contextWindow: () => 200_000,
    // eslint-disable-next-line require-yield -- it fails before its first event
    async *run(): AsyncIterable<ProviderEvent> {
      throw error
    },
  })
}

const LIST_PROJECTS = {
  name: "list_projects",
  description: "Lists projects.",
  inputSchema: { type: "object" },
}

function setup(
  provider: AiProvider,
  {
    claimed = aReply() as MessageRow | null,
    lastSeq = 0,
    appendFails = false,
    settledElsewhere = false,
    settleFails = false,
    left = [] as { kind: string; payload: unknown }[],
  } = {}
) {
  /** What ran in a tenant scope, and whose. */
  const scoped: string[] = []
  const inScope = (step: string) => {
    scoped.push(`${step}:${TenantStorage.current()?.workspaceId}`)
  }
  const stored: WrittenChunk[] = []
  /** The scope each append's hold of the reply's row ran in. */
  const held: (string | undefined)[] = []
  const messages = {
    claim: vi.fn(async () => {
      inScope("claim")
      return claimed
    }),
    history: vi.fn(async () => {
      inScope("history")
      return [aMessage()]
    }),
    cancelRequested: vi.fn(async () => false),
    holdStreaming: vi.fn(async () => {
      held.push(TenantStorage.current()?.workspaceId)
      return !settledElsewhere
    }),
    settle: vi.fn(async (_ws: string, _id: string, outcome: object) => {
      inScope("settle")
      if (settleFails) throw new Error("still away")
      return claimed ? { ...claimed, ...outcome } : null
    }),
  }
  const chunks = {
    lastSeq: vi.fn(async () => lastSeq),
    listForMessage: vi.fn(async () => {
      inScope("list-chunks")
      return left
    }),
    deleteForMessage: vi.fn(async () => {
      inScope("delete-chunks")
    }),
    append: vi.fn(async (_ws: string, _id: string, batch: WrittenChunk[]) => {
      inScope("append")
      if (appendFails) throw new Error("connection lost")
      stored.push(...batch)
    }),
  }
  const tools = {
    definitions: [LIST_PROJECTS],
    titleOf: vi.fn(() => "Looked up projects"),
    run: vi.fn(async () => {
      scoped.push(`tool:${TenantStorage.current()?.workspaceId}`)
      return {
        ok: true as const,
        output: { projects: [{ name: "Apollo" }] },
        summary: "Found 1 project",
      }
    }),
  }
  const scopes = new TenantScopes({
    transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ execute: vi.fn() }),
  } as never)
  const processor = new ChatProcessor(
    scopes,
    messages as unknown as MessagesRepository,
    chunks as unknown as MessageChunksRepository,
    new AiProviderRegistry([provider]),
    tools as unknown as ChatToolRegistry
  )
  return { processor, messages, chunks, tools, scoped, stored, held }
}

beforeEach(() => {
  for (const level of ["log", "warn", "error", "debug"] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("ChatProcessor", () => {
  it("claims the reply, calls the model outside any scope and settles it completed", async () => {
    const { provider, calls } = scripted([{ deltas: ["Two ", "are."] }])
    const { processor, messages, chunks, scoped } = setup(provider)

    await expect(processor.process(aJob(), TOKEN)).resolves.toEqual({
      items: 1,
    })

    expect(messages.claim).toHaveBeenCalledWith(WORKSPACE, REPLY)
    expect(messages.history).toHaveBeenCalledWith(
      WORKSPACE,
      CONVERSATION,
      chatConfig.historyMessages
    )
    expect(calls).toHaveLength(1)
    expect(calls[0]!.inScope).toBe(false)
    expect(calls[0]!.request).toEqual({
      model: "claude-opus-5-6",
      params: {},
      system: chatConfig.systemPrompt,
      messages: [{ role: "user", content: "Which projects are active?" }],
      tools: [LIST_PROJECTS],
      maxOutputTokens: chatConfig.maxOutputTokens,
    })
    expect(messages.settle).toHaveBeenCalledWith(WORKSPACE, REPLY, {
      state: "completed",
      parts: [{ type: "text", text: "Two are." }],
      failure: null,
      inputTokens: 10,
      outputTokens: 10,
    })
    // The message is the truth once it settles: its stream's events go with
    // the settlement, in its transaction.
    expect(chunks.deleteForMessage).toHaveBeenCalledWith(WORKSPACE, REPLY)
    expect(scoped.slice(0, 2)).toEqual([
      `claim:${WORKSPACE}`,
      `history:${WORKSPACE}`,
    ])
    expect(scoped.slice(-2)).toEqual([
      `settle:${WORKSPACE}`,
      `delete-chunks:${WORKSPACE}`,
    ])
  })

  it("never runs a reply that is already settled, gone, or stripped of its conversation", async () => {
    for (const claimed of [null, aReply({ conversationId: null })]) {
      const { provider, calls } = scripted([{ deltas: ["Never."] }])
      const { processor, messages, chunks } = setup(provider, { claimed })

      await expect(processor.process(aJob(), TOKEN)).resolves.toEqual({
        items: 0,
      })

      expect(calls).toEqual([])
      expect(messages.settle).not.toHaveBeenCalled()
      expect(chunks.append).not.toHaveBeenCalled()
    }
  })

  it("settles a reply a member stopped before this delivery as cancelled, and calls no model", async () => {
    const { provider, calls } = scripted([{ deltas: ["Never."] }])
    const { processor, messages } = setup(provider, {
      claimed: aReply({ cancelRequestedAt: new Date() }),
    })

    await expect(processor.process(aJob(), TOKEN)).resolves.toEqual({
      items: 1,
    })

    expect(calls).toEqual([])
    expect(messages.settle).toHaveBeenCalledWith(WORKSPACE, REPLY, {
      state: "cancelled",
      parts: [],
      failure: null,
      inputTokens: null,
      outputTokens: null,
    })
  })

  it("runs the model's tool for the member the reply answers, in a scope of its own, and stores each step as it happens", async () => {
    const { provider, calls } = scripted([
      {
        deltas: ["Let me look."],
        toolCalls: [{ name: "list_projects", input: { state: "active" } }],
      },
      { deltas: ["One is: Apollo."] },
    ])
    const { processor, messages, tools, stored, scoped } = setup(provider)

    await processor.process(aJob(), TOKEN)

    expect(tools.run).toHaveBeenCalledWith(
      "list_projects",
      { state: "active" },
      { workspaceId: WORKSPACE, userId: USER }
    )
    // The registry opens the tool's scope; the processor holds none around it.
    expect(scoped).toContain("tool:undefined")
    expect(calls.map((call) => call.inScope)).toEqual([false, false])
    // The text before the call and the call go out together, at once.
    expect(stored).toEqual([
      { seq: 1, kind: "text", payload: { delta: "Let me look." } },
      {
        seq: 2,
        kind: "tool_call",
        payload: {
          id: expect.any(String),
          name: "list_projects",
          title: "Looked up projects",
          input: { state: "active" },
        },
      },
      {
        seq: 3,
        kind: "tool_result",
        payload: {
          id: expect.any(String),
          state: "succeeded",
          summary: "Found 1 project",
        },
      },
    ])
    expect(scoped.filter((step) => step.startsWith("append"))).toEqual([
      `append:${WORKSPACE}`,
      `append:${WORKSPACE}`,
    ])
    expect(messages.settle).toHaveBeenCalledWith(
      WORKSPACE,
      REPLY,
      expect.objectContaining({
        state: "completed",
        parts: [
          { type: "text", text: "Let me look." },
          expect.objectContaining({
            type: "tool_call",
            state: "succeeded",
            summary: "Found 1 project",
          }),
          { type: "text", text: "One is: Apollo." },
        ],
        // Both model calls.
        inputTokens: 20,
        outputTokens: 20,
      })
    )
  })

  it("offers the model no tools when the member the reply answers is gone", async () => {
    const { provider, calls } = scripted([
      { toolCalls: [{ name: "list_projects", input: {} }] },
      { deltas: ["I can't look that up."] },
    ])
    const { processor, tools, messages } = setup(provider, {
      claimed: aReply({ createdBy: null }),
    })

    await processor.process(aJob(), TOKEN)

    expect(calls[0]!.request.tools).toEqual([])
    // A model that calls one anyway is told there is no one to run it for.
    expect(tools.run).not.toHaveBeenCalled()
    expect(messages.settle).toHaveBeenCalledWith(
      WORKSPACE,
      REPLY,
      expect.objectContaining({
        state: "completed",
        parts: [
          expect.objectContaining({
            type: "tool_call",
            state: "failed",
            summary: "This tool isn't available.",
          }),
          { type: "text", text: "I can't look that up." },
        ],
      })
    )
  })

  it("starts a reply over when a delivery that never settled left events behind: they are cleared and a reset written past them", async () => {
    const { provider } = scripted([
      { toolCalls: [{ name: "list_projects", input: {} }] },
      { deltas: ["Done."] },
    ])
    const { processor, chunks, stored, scoped } = setup(provider, {
      lastSeq: 7,
    })

    await processor.process(aJob({ attemptsMade: 1 }), TOKEN)

    // Cleared and reset in the claim's own scope, before the model is called.
    expect(scoped.slice(0, 4)).toEqual([
      `claim:${WORKSPACE}`,
      `delete-chunks:${WORKSPACE}`,
      `append:${WORKSPACE}`,
      `history:${WORKSPACE}`,
    ])
    expect(chunks.append).toHaveBeenNthCalledWith(1, WORKSPACE, REPLY, [
      { seq: 8, kind: "reset", payload: {} },
    ])
    // A reader at any earlier position reads on from the reset.
    expect(stored.map((chunk) => [chunk.seq, chunk.kind])).toEqual([
      [8, "reset"],
      [9, "tool_call"],
      [10, "tool_result"],
    ])
  })

  it("settles a reply the member stops while the model writes as cancelled, with what was written", async () => {
    // Read for a stop every few milliseconds, so the test need not wait a second.
    const config = chatConfig as { cancelPollMs: number }
    const usual = config.cancelPollMs
    config.cancelPollMs = 10
    try {
      const { provider } = scripted([
        { deltas: Array.from({ length: 200 }, () => "word "), delayMs: 5 },
      ])
      const { processor, messages } = setup(provider)
      // The Member's stop arrives on the third read.
      messages.cancelRequested
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false)
        .mockResolvedValue(true)

      await expect(processor.process(aJob(), TOKEN)).resolves.toEqual({
        items: 1,
      })

      expect(messages.cancelRequested).toHaveBeenCalledWith(WORKSPACE, REPLY)
      const outcome = messages.settle.mock.calls[0]![2] as {
        state: string
        failure: string | null
        parts: { text: string }[]
      }
      expect(outcome.state).toBe("cancelled")
      expect(outcome.failure).toBeNull()
      expect(outcome.parts[0]!.text.length).toBeGreaterThan(0)
      expect(outcome.parts[0]!.text.length).toBeLessThan(200 * 5)
    } finally {
      config.cancelPollMs = usual
    }
  })

  it("throws a retryable failure while nothing has been written and the ladder has attempts left, the reply left streaming", async () => {
    const error = new ProviderError("rate_limited", true, { status: 429 })
    const { provider } = failing(error)
    const { processor, messages } = setup(provider)

    await expect(
      processor.process(aJob({ attemptsMade: 1 }), TOKEN)
    ).rejects.toBe(error)

    expect(messages.settle).not.toHaveBeenCalled()
  })

  it("settles the reply failed on the last attempt, and fails the job without another retry", async () => {
    const { provider } = failing(new ProviderError("transport", true))
    const { processor, messages } = setup(provider)

    await expect(
      processor.process(aJob({ attemptsMade: 2 }), TOKEN)
    ).rejects.toBeInstanceOf(UnrecoverableError)

    expect(messages.settle).toHaveBeenCalledWith(WORKSPACE, REPLY, {
      state: "failed",
      parts: [],
      failure: REPLY_FAILURES.transport,
      inputTokens: null,
      outputTokens: null,
    })
  })

  it("settles a failure that cannot change at once, whatever attempts are left", async () => {
    const { provider } = failing(new ProviderError("authentication", false))
    const { processor, messages } = setup(provider)

    await expect(processor.process(aJob(), TOKEN)).rejects.toBeInstanceOf(
      UnrecoverableError
    )

    expect(messages.settle).toHaveBeenCalledWith(
      WORKSPACE,
      REPLY,
      expect.objectContaining({
        state: "failed",
        failure: REPLY_FAILURES.authentication,
      })
    )
  })

  it("never retries once a reader could have seen the reply's start: it settles failed with what was written", async () => {
    const { provider, calls } = scripted([
      {
        deltas: ["Partial ", "answer"],
        fail: { code: "transport", retryable: true, afterDeltas: 1 },
      },
    ])
    const { processor, messages } = setup(provider)

    // The first attempt of three.
    await expect(processor.process(aJob(), TOKEN)).rejects.toBeInstanceOf(
      UnrecoverableError
    )

    expect(calls).toHaveLength(1)
    expect(messages.settle).toHaveBeenCalledWith(WORKSPACE, REPLY, {
      state: "failed",
      parts: [{ type: "text", text: "Partial " }],
      failure: REPLY_FAILURES.transport,
      inputTokens: null,
      outputTokens: null,
    })
  })

  it("waits for a provider's open circuit without spending an attempt", async () => {
    // Refused by `OutboundHttp`: a wait and no status, because it was never sent.
    const { provider } = failing(
      new ProviderError("transport", true, { retryAfterMs: 30_000 })
    )
    const { processor, messages } = setup(provider)
    const job = aJob({ attemptsMade: 2 })
    const before = Date.now()

    await expect(processor.process(job, TOKEN)).rejects.toBeInstanceOf(
      DelayedError
    )

    expect(job.moveToDelayed).toHaveBeenCalledTimes(1)
    const [until, token] = job.moveToDelayed.mock.calls[0]!
    expect(until).toBeGreaterThanOrEqual(before + 30_000)
    expect(token).toBe(TOKEN)
    expect(messages.settle).not.toHaveBeenCalled()
  })

  it("settles a model this worker has no provider for as failed, in the reader's words", async () => {
    const { provider, calls } = scripted([{ deltas: ["Never."] }])
    const { processor, messages } = setup(provider, {
      claimed: aReply({ model: "openai:gpt-6.2-sol" }),
    })

    await expect(processor.process(aJob(), TOKEN)).rejects.toBeInstanceOf(
      UnrecoverableError
    )

    expect(calls).toEqual([])
    expect(messages.settle).toHaveBeenCalledWith(
      WORKSPACE,
      REPLY,
      expect.objectContaining({
        state: "failed",
        failure: REPLY_FAILURES.unavailable,
      })
    )
  })

  it("fails the job, the reply left streaming for the next delivery, when the stream cannot be written", async () => {
    const { provider } = scripted([
      { toolCalls: [{ name: "list_projects", input: {} }] },
      { deltas: ["Done."] },
    ])
    const { processor, messages } = setup(provider, { appendFails: true })

    await expect(processor.process(aJob(), TOKEN)).rejects.toThrow(
      "connection lost"
    )

    expect(messages.settle).not.toHaveBeenCalled()
  })

  it("settles the reply failed with what its stream held when the last attempt cannot write it, so none is left streaming", async () => {
    const { provider } = scripted([
      { toolCalls: [{ name: "list_projects", input: {} }] },
      { deltas: ["Done."] },
    ])
    const { processor, messages, chunks, scoped } = setup(provider, {
      appendFails: true,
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

    await expect(
      processor.process(aJob({ attemptsMade: 2 }), TOKEN)
    ).rejects.toThrow("connection lost")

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
    expect(chunks.deleteForMessage).toHaveBeenCalledWith(WORKSPACE, REPLY)
    // One scope: what the stream held, the settlement and the clearing.
    expect(scoped.slice(-3)).toEqual([
      `list-chunks:${WORKSPACE}`,
      `settle:${WORKSPACE}`,
      `delete-chunks:${WORKSPACE}`,
    ])
  })

  it("settles a reply whose last attempt could not even claim it", async () => {
    const { provider, calls } = scripted([{ deltas: ["Never."] }])
    const { processor, messages } = setup(provider)
    messages.claim.mockRejectedValue(new Error("connection lost"))

    await expect(
      processor.process(aJob({ attemptsMade: 2 }), TOKEN)
    ).rejects.toThrow("connection lost")

    expect(calls).toEqual([])
    expect(messages.settle).toHaveBeenCalledExactlyOnceWith(
      WORKSPACE,
      REPLY,
      expect.objectContaining({
        state: "failed",
        failure: REPLY_FAILURES.interrupted,
      })
    )
  })

  it("fails the job with its own error when the last attempt's settlement cannot be written either", async () => {
    const { provider } = scripted([
      { toolCalls: [{ name: "list_projects", input: {} }] },
      { deltas: ["Done."] },
    ])
    const { processor, chunks } = setup(provider, {
      appendFails: true,
      settleFails: true,
    })
    const warn = vi.spyOn(Logger.prototype, "warn")

    await expect(
      processor.process(aJob({ attemptsMade: 2 }), TOKEN)
    ).rejects.toThrow("connection lost")

    expect(chunks.deleteForMessage).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(
      {
        workspace_id: WORKSPACE,
        message_id: REPLY,
        err: expect.objectContaining({ message: "still away" }),
      },
      "a reply out of attempts could not be settled"
    )
  })

  it("holds the reply's row streaming for each append, and stops without a retry once it was settled without this worker", async () => {
    const turns = [
      { toolCalls: [{ name: "list_projects", input: {} }] },
      { deltas: ["Done."] },
    ]
    const live = setup(scripted(turns).provider)

    await live.processor.process(aJob(), TOKEN)

    expect(live.held.length).toBeGreaterThan(0)
    expect(new Set(live.held)).toEqual(new Set([WORKSPACE]))
    expect(live.messages.holdStreaming).toHaveBeenCalledWith(WORKSPACE, REPLY)

    const late = setup(scripted(turns).provider, {
      settledElsewhere: true,
    })

    await expect(
      late.processor.process(aJob({ attemptsMade: 2 }), TOKEN)
    ).resolves.toEqual({ items: 0 })

    expect(late.chunks.append).not.toHaveBeenCalled()
    expect(late.stored).toEqual([])
    expect(late.messages.settle).not.toHaveBeenCalled()
  })

  it("refuses a job it does not know before it touches the database", async () => {
    const { provider } = scripted([{ deltas: ["Never."] }])
    const { processor, messages } = setup(provider)

    await expect(
      processor.process(aJob({ name: "summarise" }), TOKEN)
    ).rejects.toBeInstanceOf(UnknownJobError)

    expect(messages.claim).not.toHaveBeenCalled()
  })

  it("discards a job whose payload it cannot read", async () => {
    const { provider } = scripted([{ deltas: ["Never."] }])
    const { processor, messages } = setup(provider)

    for (const data of [{}, { workspaceId: WORKSPACE }, { messageId: 7 }]) {
      await expect(
        processor.process(aJob({ data }), TOKEN)
      ).rejects.toBeInstanceOf(UnrecoverableError)
    }
    expect(messages.claim).not.toHaveBeenCalled()
  })
})
