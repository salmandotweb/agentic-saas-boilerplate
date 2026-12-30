import type { ChatPartEvent } from "@acme/shared/schemas"

import type {
  AiProvider,
  ProviderContinuation,
  ProviderEvent,
  ProviderRequest,
} from "../../ai/core/providers/ai-provider.js"
import { ProviderError } from "../../ai/core/providers/provider-error.js"
import { StubProvider, type StubTurn } from "../../ai/core/providers/stub.js"
import { requestUsage } from "../../ai/core/providers/token-usage.js"
import { priceUsage } from "../../ai/price-book.js"
import {
  type ReplyRunInput,
  type ReplyTools,
  runReply,
  type ToolCallResult,
} from "./reply-run.js"

/**
 * `runReply` with the `StubProvider` on a script for a model and a table of
 * functions for tools: the loop's own rules — relay, run, hand back, call
 * again, stop — with no database and no queue. `chat.processor.spec.ts`
 * holds what the processor does around it.
 */

const LIST_PROJECTS = {
  name: "list_projects",
  description: "Lists projects.",
  inputSchema: { type: "object" },
}

function setup(
  turns: readonly StubTurn[],
  options: {
    maxSteps?: number
    tools?: Record<string, (input: unknown) => ToolCallResult>
    signal?: AbortSignal
    provider?: Pick<AiProvider, "run">
  } = {}
) {
  const requests: ProviderRequest[] = []
  const stub = new StubProvider("anthropic", { tokenCount: 10, turns })
  const provider: Pick<AiProvider, "run"> = options.provider ?? {
    run(request, signal) {
      requests.push(structuredClone(request))
      return stub.run(request, signal)
    },
  }
  const events: ChatPartEvent[] = []
  const ran: { name: string; input: unknown }[] = []
  const handlers = options.tools ?? {
    list_projects: () => ({
      ok: true,
      output: { projects: [{ name: "Apollo" }] },
      summary: "Found 1 project",
    }),
  }
  const tools: ReplyTools = {
    definitions: [LIST_PROJECTS],
    titleOf: (name) =>
      name === "list_projects" ? "Looked up projects" : "Tried a tool",
    run: async (name, input) => {
      ran.push({ name, input })
      return (
        handlers[name]?.(input) ?? {
          ok: false,
          error: `There is no tool named ${name}.`,
          summary: "This tool isn't available.",
        }
      )
    },
  }
  const input: ReplyRunInput = {
    provider,
    model: "claude-opus-5-6",
    system: "You are a helpful assistant.",
    maxOutputTokens: 1_000,
    maxSteps: options.maxSteps ?? 6,
    history: [{ role: "user", content: "Which projects are active?" }],
    tools,
    emit: async (event) => {
      events.push(event)
    },
    signal: options.signal ?? new AbortController().signal,
  }
  return { input, requests, events, ran }
}

describe("runReply", () => {
  it("relays the model's text as it streams and ends when the model does", async () => {
    const { input, requests, events, ran } = setup([
      { deltas: ["Two ", "are ", "active."] },
    ])

    const run = await runReply(input)

    expect(run).toEqual({
      end: { kind: "finished", stopReason: "end_turn" },
      usage: { inputTokens: 10, outputTokens: 10 },
      providerUsage: requestUsage({ inputTokens: 10, outputTokens: 10 }),
    })
    expect(events).toEqual([
      { event: "text", data: { delta: "Two " } },
      { event: "text", data: { delta: "are " } },
      { event: "text", data: { delta: "active." } },
    ])
    expect(requests).toEqual([
      {
        model: "claude-opus-5-6",
        params: {},
        system: "You are a helpful assistant.",
        messages: [{ role: "user", content: "Which projects are active?" }],
        tools: [LIST_PROJECTS],
        maxOutputTokens: 1_000,
      },
    ])
    expect(ran).toEqual([])
  })

  it("runs the tool the model asks for, hands the result back and calls the model again", async () => {
    const { input, requests, events, ran } = setup([
      {
        deltas: ["Let me look."],
        toolCalls: [{ name: "list_projects", input: { state: "active" } }],
      },
      { deltas: ["One is: Apollo."] },
    ])

    const run = await runReply(input)

    expect(run.end).toEqual({ kind: "finished", stopReason: "end_turn" })
    // Summed over both calls.
    expect(run.usage).toEqual({ inputTokens: 20, outputTokens: 20 })
    expect(ran).toEqual([{ name: "list_projects", input: { state: "active" } }])
    const callId = (events[1] as Extract<ChatPartEvent, { event: "tool_call" }>)
      .data.id
    expect(events).toEqual([
      { event: "text", data: { delta: "Let me look." } },
      {
        event: "tool_call",
        data: {
          id: callId,
          name: "list_projects",
          title: "Looked up projects",
          input: { state: "active" },
        },
      },
      {
        event: "tool_result",
        data: { id: callId, state: "succeeded", summary: "Found 1 project" },
      },
      { event: "text", data: { delta: "One is: Apollo." } },
    ])
    // The second call is given the model's own turn, then the tool's output.
    expect(requests).toHaveLength(2)
    expect(requests[1]!.messages).toEqual([
      { role: "user", content: "Which projects are active?" },
      { role: "assistant", content: "Let me look." },
      {
        role: "assistant",
        toolCalls: [
          { id: callId, name: "list_projects", input: { state: "active" } },
        ],
      },
      { role: "tool", callId, output: { projects: [{ name: "Apollo" }] } },
    ])
  })

  it("tells the model and the reader when a tool refuses or is unknown, and carries on", async () => {
    const { input, requests, events } = setup(
      [
        {
          toolCalls: [
            { name: "list_projects", input: {} },
            { name: "delete_everything", input: { sure: true } },
          ],
        },
        { deltas: ["I couldn't do that."] },
      ],
      {
        tools: {
          list_projects: () => ({
            ok: false,
            error:
              "The member this reply is for is not allowed to use this tool.",
            summary: "Not allowed for the member who asked.",
          }),
        },
      }
    )

    const run = await runReply(input)

    expect(run.end).toEqual({ kind: "finished", stopReason: "end_turn" })
    expect(events.filter((event) => event.event === "tool_result")).toEqual([
      {
        event: "tool_result",
        data: {
          id: expect.any(String),
          state: "failed",
          summary: "Not allowed for the member who asked.",
        },
      },
      {
        event: "tool_result",
        data: {
          id: expect.any(String),
          state: "failed",
          summary: "This tool isn't available.",
        },
      },
    ])
    expect(events[2]).toMatchObject({
      event: "tool_call",
      data: { name: "delete_everything", title: "Tried a tool" },
    })
    const results = requests[1]!.messages.filter((item) => item.role === "tool")
    expect(results).toEqual([
      {
        role: "tool",
        callId: expect.any(String),
        output: null,
        error: "The member this reply is for is not allowed to use this tool.",
      },
      {
        role: "tool",
        callId: expect.any(String),
        output: null,
        error: "There is no tool named delete_everything.",
      },
    ])
  })

  it("stops at the step cap when the model keeps asking for tools", async () => {
    const { input, requests, ran } = setup(
      [{ toolCalls: [{ name: "list_projects", input: {} }] }],
      { maxSteps: 3 }
    )

    const run = await runReply(input)

    expect(run).toEqual({
      end: { kind: "step_limit" },
      usage: { inputTokens: 30, outputTokens: 30 },
      providerUsage: requestUsage({ inputTokens: 30, outputTokens: 30 }),
    })
    expect(requests).toHaveLength(3)
    expect(ran).toHaveLength(3)
  })

  it("ends on the model's own stop reason: a refusal, or the output cap", async () => {
    for (const stopReason of ["refusal", "max_tokens"] as const) {
      const { input } = setup([{ deltas: ["Partly."], stopReason }])
      expect((await runReply(input)).end).toEqual({
        kind: "finished",
        stopReason,
      })
    }
  })

  it("ends on a provider's failure, with the failure for the processor to read", async () => {
    const { input, events } = setup([
      {
        deltas: ["Partial ", "answer"],
        fail: { code: "rate_limited", retryable: true, afterDeltas: 1 },
      },
    ])

    const run = await runReply(input)

    expect(run.end).toEqual({ kind: "provider_error", code: "rate_limited" })
    expect(run.failure).toBeInstanceOf(ProviderError)
    expect(run.failure).toMatchObject({ code: "rate_limited", retryable: true })
    expect(run.usage).toBeNull()
    expect(run.providerUsage).toBeUndefined()
    expect(events).toEqual([{ event: "text", data: { delta: "Partial " } }])
  })

  it("keeps the usage of the steps before a failure", async () => {
    const { input } = setup([
      { toolCalls: [{ name: "list_projects", input: {} }] },
      { fail: { code: "transport", retryable: true } },
    ])

    const run = await runReply(input)

    expect(run.end).toEqual({ kind: "provider_error", code: "transport" })
    expect(run.usage).toEqual({ inputTokens: 10, outputTokens: 10 })
  })

  it("turns an error that is not a provider's into one, with nothing of its message", async () => {
    const { input } = setup([], {
      provider: {
        // eslint-disable-next-line require-yield -- it fails before its first event
        async *run(): AsyncIterable<ProviderEvent> {
          throw new Error("secret detail from a vendor")
        },
      },
    })

    const run = await runReply(input)

    expect(run.end.kind).toBe("provider_error")
    expect(run.failure).toBeInstanceOf(ProviderError)
    expect(JSON.stringify(run)).not.toContain("secret")
  })

  it("fails a stream that ended without the model's done", async () => {
    const { input } = setup([], {
      provider: {
        async *run(): AsyncIterable<ProviderEvent> {
          yield { type: "text", delta: "Cut off" }
        },
      },
    })

    const run = await runReply(input)

    expect(run.end).toEqual({
      kind: "provider_error",
      code: "invalid_response",
    })
    expect(run.failure).toMatchObject({ retryable: true })
  })

  it("counts cache reads and writes with the rest of the input, and takes the call's last usage snapshot", async () => {
    const { input } = setup([], {
      provider: {
        async *run(): AsyncIterable<ProviderEvent> {
          const usage = requestUsage({
            inputTokens: 100,
            cachedInputTokens: 400,
            cacheWriteInputTokens: 50,
            outputTokens: 5,
          })
          yield { type: "usage", usage }
          yield { type: "text", delta: "Done." }
          yield {
            type: "done",
            stopReason: "end_turn",
            usage: { ...usage, outputTokens: 12 },
          }
        },
      },
    })

    expect((await runReply(input)).usage).toEqual({
      inputTokens: 550,
      outputTokens: 12,
    })
  })

  it("adds each step's usage with its long-prompt share, so the reply prices exactly", async () => {
    // Claude Haiku 5.5 prices a request over 100,000 prompt tokens whole at
    // its long rates: the first step is under, the second is over.
    const steps = [
      requestUsage({ inputTokens: 60_000, outputTokens: 1_000 }, 100_000),
      requestUsage(
        {
          inputTokens: 20_000,
          cachedInputTokens: 100_000,
          outputTokens: 2_000,
        },
        100_000
      ),
    ]
    let call = 0
    const { input } = setup([], {
      provider: {
        async *run(): AsyncIterable<ProviderEvent> {
          const usage = steps[call]!
          call += 1
          if (call === 1) {
            yield {
              type: "tool_call",
              id: "call-1",
              name: "list_projects",
              input: {},
            }
          }
          yield {
            type: "done",
            stopReason: call === 1 ? "tool_use" : "end_turn",
            usage,
          }
        },
      },
    })

    const run = await runReply(input)

    expect(run.usage).toEqual({ inputTokens: 180_000, outputTokens: 3_000 })
    expect(run.providerUsage).toEqual({
      inputTokens: 80_000,
      cachedInputTokens: 100_000,
      cacheWriteInputTokens: 0,
      outputTokens: 3_000,
      webSearchRequests: 0,
      longPrompt: {
        inputTokens: 20_000,
        cachedInputTokens: 100_000,
        cacheWriteInputTokens: 0,
        outputTokens: 2_000,
      },
    })
    // 60,000 × 10 + 1,000 × 50 at the base rates, then 20,000 × 50 +
    // 100,000 × 5 + 2,000 × 250 at the long ones: 2,650,000 / 1,000,000.
    expect(
      priceUsage("anthropic:claude-haiku-5-5", run.providerUsage!)
    ).toEqual({ costCents: 3, priced: true })
  })

  it("hands a provider's own record of its turn back whole, in place of the text and calls it read", async () => {
    const turn: ProviderContinuation = {
      provider: "anthropic",
      value: JSON.stringify([
        { type: "thinking", thinking: "", signature: "sig-1" },
        { type: "text", text: "Let me look." },
        { type: "tool_use", id: "toolu_1", name: "list_projects", input: {} },
      ]),
      pendingTools: false,
    }
    const requests: ProviderRequest[] = []
    const { input } = setup([], {
      provider: {
        async *run(request): AsyncIterable<ProviderEvent> {
          requests.push(structuredClone(request))
          const usage = requestUsage({ inputTokens: 1, outputTokens: 1 })
          if (requests.length < 3) {
            yield { type: "text", delta: "Let me look." }
            yield {
              type: "tool_call",
              id: "toolu_1",
              name: "list_projects",
              input: {},
            }
            yield {
              type: "done",
              stopReason: "tool_use",
              usage,
              continuation: turn,
            }
          } else {
            yield { type: "text", delta: "One is: Apollo." }
            yield { type: "done", stopReason: "end_turn", usage }
          }
        },
      },
    })

    await runReply(input)

    const result = {
      role: "tool",
      callId: "toolu_1",
      output: { projects: [{ name: "Apollo" }] },
    }
    // The record stands for the turn: no text or tool-call message beside
    // it, and nothing but the tool's result after it.
    expect(requests[1]!.messages).toEqual([
      { role: "user", content: "Which projects are active?" },
      { role: "assistant", continuation: turn },
      result,
    ])
    // Append-only: what the second call was sent is what the third call is
    // sent, under the same system prompt and tools.
    expect(requests[2]!.messages).toEqual([
      ...requests[1]!.messages,
      { role: "assistant", continuation: turn },
      result,
    ])
    for (const request of requests) {
      expect(request.system).toBe(requests[0]!.system)
      expect(request.tools).toEqual(requests[0]!.tools)
    }
  })

  it("leaves a call the provider ran itself alone", async () => {
    const { input, ran, events } = setup([], {
      provider: {
        async *run(): AsyncIterable<ProviderEvent> {
          yield {
            type: "tool_call",
            id: "srv-1",
            name: "web_search",
            input: { query: "weather" },
            server: true,
          }
          yield { type: "text", delta: "It is sunny." }
          yield {
            type: "done",
            stopReason: "end_turn",
            usage: requestUsage({
              inputTokens: 1,
              outputTokens: 1,
              webSearchRequests: 1,
            }),
          }
        },
      },
    })

    const run = await runReply(input)

    expect(run.end).toEqual({ kind: "finished", stopReason: "end_turn" })
    expect(ran).toEqual([])
    expect(events).toEqual([{ event: "text", data: { delta: "It is sunny." } }])
  })

  it("is cancelled when stopped before it starts, and calls no model", async () => {
    const abort = new AbortController()
    abort.abort()
    const { input, requests } = setup([{ deltas: ["Never."] }], {
      signal: abort.signal,
    })

    expect(await runReply(input)).toEqual({
      end: { kind: "cancelled" },
      usage: null,
    })
    expect(requests).toEqual([])
  })

  it("is cancelled when stopped while the model writes, not failed", async () => {
    const abort = new AbortController()
    const { input, events } = setup(
      [{ deltas: ["One ", "two ", "three"], delayMs: 20 }],
      { signal: abort.signal }
    )
    input.emit = async (event) => {
      events.push(event)
      abort.abort()
    }

    const run = await runReply(input)

    expect(run.end).toEqual({ kind: "cancelled" })
    expect(run.failure).toBeUndefined()
    expect(events).toEqual([{ event: "text", data: { delta: "One " } }])
  })

  it("is cancelled between two tool calls, and runs no tool after the stop", async () => {
    const abort = new AbortController()
    const { input, ran } = setup(
      [
        {
          toolCalls: [
            { name: "list_projects", input: { query: "a" } },
            { name: "list_projects", input: { query: "b" } },
          ],
        },
      ],
      {
        signal: abort.signal,
        tools: {
          list_projects: () => {
            abort.abort()
            return { ok: true, output: {}, summary: "Found no projects" }
          },
        },
      }
    )

    const run = await runReply(input)

    expect(run.end).toEqual({ kind: "cancelled" })
    expect(ran).toEqual([{ name: "list_projects", input: { query: "a" } }])
  })

  it("throws when the stream cannot be written, so the job is tried again", async () => {
    const { input } = setup([{ deltas: ["One ", "two"] }])
    const broken = new Error("connection lost")
    input.emit = async () => {
      throw broken
    }

    await expect(runReply(input)).rejects.toBe(broken)
  })
})
