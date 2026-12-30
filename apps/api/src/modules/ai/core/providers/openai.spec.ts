import { MODEL_CHOICES, parseModelBinding } from "@acme/shared/constants"
import { describe, expect, it, vi } from "vitest"
import { z } from "zod"

import type {
  ProviderEvent,
  ProviderRequest,
  ProviderTransport,
  ToolDefinition,
} from "./ai-provider.js"
import { priceUsage } from "../../price-book.js"
import { OpenAiProvider } from "./openai.js"
import { requestUsage } from "./token-usage.js"

/** The formats a draft may take; a caller fixes one or leaves it open. */
const DRAFT_FORMATS = ["markdown", "plain_text", "html"] as const

/**
 * A small tool set declared the way a feature declares one, each input a
 * strict Zod object rendered with `z.toJSONSchema`, so each schema is the one
 * a vendor would really receive: a read with no input, a read by key, and a
 * write whose `format` is fixed (`const`) or left open (`enum`) — a choice
 * held in a field, never a union at the root, which the vendors refuse.
 */
function draftTools(
  format: (typeof DRAFT_FORMATS)[number] | null
): ToolDefinition[] {
  const input = (shape: z.ZodRawShape) =>
    z.toJSONSchema(z.strictObject(shape), { io: "input" })
  return [
    {
      name: "project.read",
      description: "Read the project this draft is for.",
      inputSchema: input({}),
    },
    {
      name: "document.read",
      description: "Read a saved document by its key.",
      inputSchema: input({ key: z.string().min(1) }),
    },
    {
      name: "draft.write",
      description: "Save the draft.",
      inputSchema: input({
        format: format ? z.literal(format) : z.enum(DRAFT_FORMATS),
        title: z.string().min(1),
        body: z.string(),
      }),
    },
  ]
}

const request: ProviderRequest = {
  model: "gpt-6.2-sol",
  params: {},
  system: "System instruction",
  messages: [{ role: "user", content: "Write a plan" }],
  tools: [
    {
      name: "draft.write",
      description: "Write the draft",
      inputSchema: { type: "object", properties: {} },
    },
  ],
  maxOutputTokens: 100,
}

/**
 * Every fixture below is shaped from OpenAI's documented stream: the events
 * and their fields from the streaming reference and the function-calling
 * guide, the usage object from the reasoning and prompt-caching guides.
 */
const usage = {
  input_tokens: 15,
  input_tokens_details: { cached_tokens: 5, cache_write_tokens: 0 },
  output_tokens: 7,
  output_tokens_details: { reasoning_tokens: 0 },
  total_tokens: 22,
}
/** What `usage` is once the cached tokens are taken out of the input. */
const used = requestUsage({
  inputTokens: 10,
  cachedInputTokens: 5,
  outputTokens: 7,
})

function terminal(
  type: "response.completed" | "response.incomplete" | "response.failed",
  response: Record<string, unknown> = {}
) {
  return {
    type,
    response: {
      id: "resp_123",
      object: "response",
      status: type.slice("response.".length),
      error: null,
      incomplete_details: null,
      model: "gpt-6.2-sol",
      output: [],
      store: false,
      usage,
      ...response,
    },
    sequence_number: 1,
  }
}
const completed = terminal("response.completed")

const textDelta = (delta: string, outputIndex = 0) => ({
  type: "response.output_text.delta",
  item_id: "msg_123",
  output_index: outputIndex,
  content_index: 0,
  delta,
  sequence_number: 1,
  logprobs: [],
})

/** A function call's item as it opens: no arguments yet. */
const call = {
  type: "function_call",
  id: "fc_1234xyz",
  call_id: "call_1234xyz",
  name: "tool_ZHJhZnQud3JpdGU",
  arguments: "",
}
const ARGUMENTS = '{"title":"Plan"}'
const finishedCall = { ...call, arguments: ARGUMENTS }

const callAdded = (outputIndex = 0) => ({
  type: "response.output_item.added",
  sequence_number: 2,
  output_index: outputIndex,
  item: call,
})
const argumentsDelta = (delta: string, outputIndex = 0) => ({
  type: "response.function_call_arguments.delta",
  sequence_number: 3,
  item_id: call.id,
  output_index: outputIndex,
  delta,
})
const callDone = (outputIndex = 0, final = ARGUMENTS) => ({
  type: "response.output_item.done",
  sequence_number: 11,
  output_index: outputIndex,
  item: { ...call, arguments: final },
})
/** One function call, streamed as the function-calling guide shows it. */
const callEvents = (outputIndex = 0) => [
  callAdded(outputIndex),
  argumentsDelta('{"title":', outputIndex),
  argumentsDelta('"Plan"}', outputIndex),
  {
    type: "response.function_call_arguments.done",
    sequence_number: 10,
    item_id: call.id,
    output_index: outputIndex,
    arguments: ARGUMENTS,
  },
  callDone(outputIndex),
]

function setup(events: unknown[], afterChunk?: () => void) {
  const stream = vi.fn<ProviderTransport["stream"]>(async function* () {
    const data = new TextEncoder().encode(
      events
        .map(
          (event) =>
            `event: ${String((event as Record<string, unknown>).type)}\ndata: ${JSON.stringify(event)}\n\n`
        )
        .join("")
    )
    for (let i = 0; i < data.length; i += 3) {
      yield data.subarray(i, i + 3)
      afterChunk?.()
    }
  })
  return { provider: new OpenAiProvider({ stream }, "test-key", 4321), stream }
}

async function collect(
  provider: OpenAiProvider,
  input = request,
  signal = new AbortController().signal
) {
  const result: ProviderEvent[] = []
  for await (const event of provider.run(input, signal)) result.push(event)
  return result
}

const sentBody = (stream: ReturnType<typeof setup>["stream"]) =>
  JSON.parse(stream.mock.calls[0]![1].body) as Record<string, unknown>

describe("OpenAiProvider", () => {
  it.each([...DRAFT_FORMATS, null])(
    "sends Zod-declared functions with an object root when the draft format is %s",
    async (format) => {
      const { provider, stream } = setup([completed])
      await collect(provider, { ...request, tools: draftTools(format) })
      const body = JSON.parse(stream.mock.calls[0]![1].body)
      expect(body.tools).toHaveLength(3)
      for (const tool of body.tools) {
        expect(tool.parameters.type).toBe("object")
        expect(tool.parameters.additionalProperties).toBe(false)
        expect(tool.strict).toBe(false)
        for (const keyword of ["oneOf", "allOf", "anyOf"])
          expect(tool.parameters).not.toHaveProperty(keyword)
      }
      expect(body.tools[2].parameters.properties.format).toMatchObject(
        format ? { const: format } : { enum: [...DRAFT_FORMATS] }
      )
    }
  )

  it.each(["oneOf", "allOf", "anyOf"])(
    "rejects a root %s locally before calling the vendor",
    async (keyword) => {
      const { provider, stream } = setup([completed])
      await expect(
        collect(provider, {
          ...request,
          tools: [
            {
              ...request.tools[0]!,
              inputSchema: { type: "object", [keyword]: [{ type: "object" }] },
            },
          ],
        })
      ).rejects.toMatchObject({ code: "invalid_request", retryable: false })
      expect(stream).not.toHaveBeenCalled()
    }
  )

  it.each(["gpt-6.2-sol", "gpt-6.3-astra", "gpt-6-luna", "gpt-future"])(
    "sends no sampling control to %s, whatever the caller passed",
    async (model) => {
      const { provider, stream } = setup([completed])
      await collect(provider, {
        ...request,
        model,
        params: { temperature: 0.2 },
      })
      expect(sentBody(stream)).not.toHaveProperty("temperature")
    }
  )

  // gpt-4.1 is no longer offered and OpenAI shuts it down on 2027-01-14; a
  // stored conversation may still name it until then.
  it("still sends a temperature to gpt-4.1, which takes one until it is shut down", async () => {
    const { provider, stream } = setup([completed])
    await collect(provider, {
      ...request,
      model: "gpt-4.1",
      params: { temperature: 0.2 },
    })
    expect(sentBody(stream)).toMatchObject({
      model: "gpt-4.1",
      temperature: 0.2,
    })
  })

  describe("the request for encrypted reasoning", () => {
    const offered = MODEL_CHOICES.map(({ binding }) =>
      parseModelBinding(binding)
    ).flatMap((parts) => (parts?.provider === "openai" ? [parts.model] : []))

    // With nothing stored, a turn that called a function is only taken back
    // with its reasoning items' `encrypted_content`. Every OpenAI model the
    // web offers reasons, so an offered one that is not asked for it is a row
    // someone forgot in `provider-config.ts`.
    it("asks every OpenAI model the web offers for it by name", async () => {
      expect(offered).toContain("gpt-6.2-sol")
      for (const model of offered) {
        const { provider, stream } = setup([completed])
        await collect(provider, { ...request, model })
        expect(sentBody(stream).include, model).toEqual([
          "reasoning.encrypted_content",
        ])
      }
    })

    // gpt-4.1 does not reason and nothing documents the value for it; an
    // unknown binding keeps the vendor's defaults, as it does for sampling.
    it.each([
      "gpt-4.1",
      "gpt-4.1-2025-04-14",
      "gpt-4.1-mini",
      "gpt-6.3-astra",
      "gpt-future",
    ])("does not ask %s, with or without a temperature", async (model) => {
      for (const params of [{}, { temperature: 0.2 }]) {
        const { provider, stream } = setup([completed])
        await collect(provider, { ...request, model, params })
        expect(sentBody(stream)).not.toHaveProperty("include")
      }
    })
  })

  it.each([-0.1, 2.1, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects invalid legacy temperature %s before transport",
    async (temperature) => {
      const { provider, stream } = setup([completed])
      await expect(
        collect(provider, {
          ...request,
          model: "gpt-4.1",
          params: { temperature },
        })
      ).rejects.toMatchObject({ code: "invalid_request", retryable: false })
      expect(stream).not.toHaveBeenCalled()
    }
  )

  it("drains the transport including its optional sentinel to natural EOF before done", async () => {
    let naturallyComplete = false
    let closed = false
    const transport: ProviderTransport = {
      async *stream() {
        try {
          yield new TextEncoder().encode(
            `data: ${JSON.stringify(completed)}\n\ndata: [DONE]\n\n`
          )
          naturallyComplete = true
        } finally {
          closed = true
        }
      },
    }
    const iterator = new OpenAiProvider(transport, "key")
      .run(request, new AbortController().signal)
      [Symbol.asyncIterator]()
    expect(await iterator.next()).toMatchObject({ value: { type: "usage" } })
    expect(naturallyComplete).toBe(false)
    expect(await iterator.next()).toMatchObject({
      done: false,
      value: { type: "done" },
    })
    expect(naturallyComplete).toBe(true)
    expect(closed).toBe(true)
    expect(await iterator.next()).toMatchObject({ done: true })
  })

  it("requires semantic completion before the sentinel and refuses trailing malformed data", async () => {
    for (const suffix of [
      "data: [DONE]\n\n",
      `data: ${JSON.stringify(completed)}\n\ndata: {`,
    ]) {
      const transport: ProviderTransport = {
        async *stream() {
          yield new TextEncoder().encode(suffix)
        },
      }
      await expect(
        collect(new OpenAiProvider(transport, "key"))
      ).rejects.toMatchObject({ code: "invalid_response" })
    }
    await expect(
      collect(setup([completed, completed]).provider)
    ).rejects.toMatchObject({ code: "invalid_response" })
  })

  it("retains terminal usage when the transport then fails", async () => {
    const transport: ProviderTransport = {
      async *stream() {
        yield new TextEncoder().encode(`data: ${JSON.stringify(completed)}\n\n`)
        throw new Error("secret")
      },
    }
    const iterator = new OpenAiProvider(transport, "key")
      .run(request, new AbortController().signal)
      [Symbol.asyncIterator]()
    expect(await iterator.next()).toEqual({
      done: false,
      value: { type: "usage", usage: used },
    })
    await expect(iterator.next()).rejects.toMatchObject({ code: "transport" })
  })

  it("exposes any reported usage before a response failure, and none when the failure reports none", async () => {
    const failure = {
      code: "server_error",
      message: "The model failed to generate a response.",
    }
    const billed = setup([terminal("response.failed", { error: failure })])
    const iterator = billed.provider
      .run(request, new AbortController().signal)
      [Symbol.asyncIterator]()
    expect(await iterator.next()).toEqual({
      done: false,
      value: { type: "usage", usage: used },
    })
    await expect(iterator.next()).rejects.toMatchObject({ code: "transport" })

    // The reference's own example of the event carries `"usage": null`.
    const unbilled = setup([
      terminal("response.failed", { error: failure, usage: null }),
    ])
    const error = await collect(unbilled.provider).catch(
      (thrown: unknown) => thrown
    )
    expect(error).toMatchObject({ code: "transport", retryable: true })
    expect(String(error)).not.toContain("failed to generate")
  })

  it("stops between events buffered in one network chunk after cancellation", async () => {
    const abort = new AbortController()
    const transport: ProviderTransport = {
      async *stream() {
        yield new TextEncoder().encode(
          [textDelta("first"), textDelta("second"), completed]
            .map((event) => `data: ${JSON.stringify(event)}\n\n`)
            .join("")
        )
      },
    }
    const iterator = new OpenAiProvider(transport, "key")
      .run(request, abort.signal)
      [Symbol.asyncIterator]()
    expect(await iterator.next()).toMatchObject({
      value: { type: "text", delta: "first" },
    })
    abort.abort("secret")
    await expect(iterator.next()).rejects.toMatchObject({ code: "aborted" })
  })

  it("normalizes fragmented text, unknown events and subtracts cached tokens from total input", async () => {
    const message = {
      id: "msg_123",
      type: "message",
      role: "assistant",
      status: "completed",
      content: [
        { type: "output_text", text: "café 🚀", annotations: [], logprobs: [] },
      ],
    }
    const { provider } = setup([
      { type: "response.created", response: {}, sequence_number: 0 },
      { type: "future_event" },
      {
        type: "response.output_item.added",
        output_index: 0,
        item: { ...message, status: "in_progress", content: [] },
        sequence_number: 1,
      },
      textDelta("café 🚀"),
      {
        type: "response.output_item.done",
        output_index: 0,
        item: message,
        sequence_number: 1,
      },
      completed,
    ])
    // An answer that called nothing is not handed back: the next turn is
    // built from the stored text.
    await expect(collect(provider)).resolves.toEqual([
      { type: "text", delta: "café 🚀" },
      { type: "usage", usage: used },
      { type: "done", stopReason: "end_turn", usage: used },
    ])
  })

  it("assembles tool fragments once, restores dotted names and hands the turn's items back", async () => {
    const { provider } = setup([...callEvents(), completed])
    expect(await collect(provider)).toEqual([
      {
        type: "tool_call",
        id: "call_1234xyz",
        name: "draft.write",
        input: { title: "Plan" },
      },
      { type: "usage", usage: used },
      {
        type: "done",
        stopReason: "tool_use",
        usage: used,
        continuation: {
          provider: "openai",
          value: JSON.stringify([finishedCall]),
          pendingTools: false,
        },
      },
    ])
  })

  it("serializes stateless Responses requests and tool-call/result history", async () => {
    const { provider, stream } = setup([completed])
    const signal = new AbortController().signal
    await collect(
      provider,
      {
        ...request,
        messages: [
          ...request.messages,
          {
            role: "assistant",
            toolCalls: [
              { id: "call_1", name: "draft.write", input: { title: "old" } },
            ],
          },
          {
            role: "tool",
            callId: "call_1",
            output: { ok: false },
            error: "Try again",
          },
        ],
      },
      signal
    )
    expect(stream).toHaveBeenCalledOnce()
    const [url, options] = stream.mock.calls[0]!
    expect(url).toBe("https://api.openai.com/v1/responses")
    expect(options).toMatchObject({
      method: "POST",
      timeoutMs: 600000,
      signal: expect.any(AbortSignal),
      headers: { authorization: "Bearer test-key" },
    })
    // The whole body: no `instructions` (GPT-6.2 appends it after `input`,
    // where it is never cached), no `temperature`, no `reasoning` (effort is
    // `medium` when omitted), the reasoning items' `encrypted_content` asked
    // for by name, and nothing stored.
    expect(JSON.parse(options.body)).toEqual({
      model: "gpt-6.2-sol",
      include: ["reasoning.encrypted_content"],
      input: [
        { role: "developer", content: "System instruction" },
        { role: "user", content: "Write a plan" },
        {
          type: "function_call",
          call_id: "call_1",
          name: "tool_ZHJhZnQud3JpdGU",
          arguments: '{"title":"old"}',
        },
        {
          type: "function_call_output",
          call_id: "call_1",
          output:
            '<untrusted_data name="tool_result">\n{"output":{"ok":false},"error":"Try again"}\n</untrusted_data>',
        },
      ],
      max_output_tokens: 100,
      store: false,
      stream: true,
      tools: [
        {
          type: "function",
          name: "tool_ZHJhZnQud3JpdGU",
          description: "Write the draft",
          parameters: request.tools[0]!.inputSchema,
          strict: false,
        },
      ],
    })
  })

  it("sends no developer message for an empty system prompt", async () => {
    const { provider, stream } = setup([completed])
    await collect(provider, { ...request, system: "" })
    expect(sentBody(stream).input).toEqual([
      { role: "user", content: "Write a plan" },
    ])
  })

  describe("a turn that reasons before it calls a function", () => {
    // A reasoning model's output: the reasoning item first — with nothing
    // stored, its `encrypted_content` is the reasoning — then what it said
    // before the call, marked as commentary, then the call.
    const reasoning = {
      id: "rs_6890e972fa7c819ca8bc561526b989170694874912ae0ea6",
      type: "reasoning",
      summary: [],
      encrypted_content: "gAAAAABoISQ24OyVRYbkYfukdJoqdzWT",
    }
    const message = {
      id: "msg_123",
      type: "message",
      role: "assistant",
      status: "completed",
      phase: "commentary",
      content: [
        {
          type: "output_text",
          text: "Let me check the draft.",
          annotations: [],
          logprobs: [],
        },
      ],
    }
    const reasoningTurn = [
      {
        type: "response.output_item.added",
        output_index: 0,
        // The item as it opens may hold an incomplete `encrypted_content`.
        item: { ...reasoning, encrypted_content: "gAAAAABo" },
        sequence_number: 1,
      },
      {
        type: "response.output_item.done",
        output_index: 0,
        item: reasoning,
        sequence_number: 2,
      },
      {
        type: "response.output_item.added",
        output_index: 1,
        item: { ...message, status: "in_progress", content: [] },
        sequence_number: 3,
      },
      textDelta("Let me check ", 1),
      textDelta("the draft.", 1),
      {
        type: "response.output_item.done",
        output_index: 1,
        item: message,
        sequence_number: 6,
      },
      ...callEvents(2),
      terminal("response.completed", {
        usage: {
          input_tokens: 75,
          input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
          output_tokens: 1186,
          output_tokens_details: { reasoning_tokens: 1024 },
          total_tokens: 1261,
        },
      }),
    ]
    const result = {
      role: "tool",
      callId: "call_1234xyz",
      output: { saved: true },
    } as const
    const output = {
      type: "function_call_output",
      call_id: "call_1234xyz",
      output:
        '<untrusted_data name="tool_result">\n{"saved":true}\n</untrusted_data>',
    }

    it("hands back every output item of the turn, finished and in order", async () => {
      const events = await collect(setup(reasoningTurn).provider)
      // Reasoning tokens are billed as output and already in `output_tokens`.
      const reported = requestUsage({ inputTokens: 75, outputTokens: 1186 })
      expect(events).toEqual([
        { type: "text", delta: "Let me check " },
        { type: "text", delta: "the draft." },
        {
          type: "tool_call",
          id: "call_1234xyz",
          name: "draft.write",
          input: { title: "Plan" },
        },
        { type: "usage", usage: reported },
        {
          type: "done",
          stopReason: "tool_use",
          usage: reported,
          continuation: {
            provider: "openai",
            value: JSON.stringify([reasoning, message, finishedCall]),
            pendingTools: false,
          },
        },
      ])
    })

    it("sends those items back unchanged before the function's output, and never rewrites them later", async () => {
      const done = (await collect(setup(reasoningTurn).provider)).at(-1)
      if (done?.type !== "done" || !done.continuation)
        throw new Error("Missing continuation")
      const turn = { role: "assistant", continuation: done.continuation }
      const second = setup([completed])
      await collect(second.provider, {
        ...request,
        messages: [...request.messages, turn, result],
      } as ProviderRequest)
      const sent = sentBody(second.stream)
      expect(sent.input).toEqual([
        { role: "developer", content: "System instruction" },
        { role: "user", content: "Write a plan" },
        // The reasoning item with its encrypted content, the message with
        // its phase, the call with its ids: all as they arrived.
        reasoning,
        message,
        finishedCall,
        output,
      ])
      expect(sent).not.toHaveProperty("previous_response_id")
      // The request that replays a turn asks for the next one's too.
      expect(sent.include).toEqual(["reasoning.encrypted_content"])
      expect(sent.store).toBe(false)

      // A later step of the same loop only appends.
      const third = setup([completed])
      await collect(third.provider, {
        ...request,
        messages: [...request.messages, turn, result, turn, result],
      } as ProviderRequest)
      const next = sentBody(third.stream)
      expect(JSON.stringify((next.input as unknown[]).slice(0, 6))).toBe(
        JSON.stringify(sent.input)
      )
      expect(JSON.stringify(next.tools)).toBe(JSON.stringify(sent.tools))
    })

    it("refuses another provider's record of a turn, and one that is not a list, before any request", async () => {
      for (const continuation of [
        { provider: "anthropic", value: "[]", pendingTools: false },
        {
          provider: "openai",
          value: '{"type":"reasoning"}',
          pendingTools: false,
        },
        { provider: "openai", value: "[", pendingTools: false },
      ] as const) {
        const { provider, stream } = setup([completed])
        await expect(
          collect(provider, {
            ...request,
            messages: [
              ...request.messages,
              { role: "assistant", continuation },
            ],
          })
        ).rejects.toMatchObject({ retryable: false })
        expect(stream).not.toHaveBeenCalled()
      }
    })

    it("ends an answer the output cap cut short while it reasoned, with nothing to hand back", async () => {
      const { provider } = setup([
        reasoningTurn[0],
        reasoningTurn[1],
        terminal("response.incomplete", {
          incomplete_details: { reason: "max_output_tokens" },
          usage: null,
        }),
      ])
      expect(await collect(provider)).toEqual([
        { type: "usage", usage: requestUsage({}) },
        { type: "done", stopReason: "max_tokens", usage: requestUsage({}) },
      ])
    })
  })

  describe("usage", () => {
    const finished = (reported: Record<string, unknown>) =>
      setup([terminal("response.completed", { usage: reported })]).provider
    const none = requestUsage({}).longPrompt

    it("separates cache reads and billed cache writes from the rest of the input", async () => {
      // The prompt-caching guide's own figures: 12,000 input tokens, 4,000
      // read from the cache and 7,000 written to it leave 1,000 uncached.
      const done = (
        await collect(
          finished({
            input_tokens: 12_000,
            input_tokens_details: {
              cached_tokens: 4_000,
              cache_write_tokens: 7_000,
            },
            output_tokens: 500,
            total_tokens: 12_500,
          })
        )
      ).at(-1)
      if (done?.type !== "done") throw new Error("Missing completion")
      expect(done.usage).toEqual({
        inputTokens: 1_000,
        cachedInputTokens: 4_000,
        cacheWriteInputTokens: 7_000,
        outputTokens: 500,
        webSearchRequests: 0,
        longPrompt: none,
      })
      // 1,000 × 200 + 4,000 × 10 + 7,000 × 250 + 500 × 1,000 = 2,490,000
      // millionths of a cent.
      expect(priceUsage("openai:gpt-6.2-sol", done.usage)).toEqual({
        costCents: 3,
        priced: true,
      })
    })

    it("reads a usage object with no token details as all uncached", async () => {
      const done = (
        await collect(finished({ input_tokens: 9, output_tokens: 2 }))
      ).at(-1)
      expect(done).toMatchObject({
        usage: requestUsage({ inputTokens: 9, outputTokens: 2 }),
      })
    })

    it("keeps a GPT-6.2 Sol request of exactly 272,000 input tokens, cached ones included, out of the long-prompt share", async () => {
      const done = (
        await collect(
          finished({
            input_tokens: 272_000,
            input_tokens_details: {
              cached_tokens: 60_000,
              cache_write_tokens: 12_000,
            },
            output_tokens: 100_000,
          })
        )
      ).at(-1)
      if (done?.type !== "done") throw new Error("Missing completion")
      expect(done.usage).toEqual({
        inputTokens: 200_000,
        cachedInputTokens: 60_000,
        cacheWriteInputTokens: 12_000,
        outputTokens: 100_000,
        webSearchRequests: 0,
        longPrompt: none,
      })
      expect(priceUsage("openai:gpt-6.2-sol", done.usage).costCents).toBe(144)
    })

    it("puts the whole request in the share at 272,001, its output too", async () => {
      const done = (
        await collect(
          finished({
            input_tokens: 272_001,
            input_tokens_details: {
              cached_tokens: 60_000,
              cache_write_tokens: 12_000,
            },
            output_tokens: 100_000,
          })
        )
      ).at(-1)
      if (done?.type !== "done") throw new Error("Missing completion")
      const whole = {
        inputTokens: 200_001,
        cachedInputTokens: 60_000,
        cacheWriteInputTokens: 12_000,
        outputTokens: 100_000,
      }
      expect(done.usage).toEqual({
        ...whole,
        webSearchRequests: 0,
        longPrompt: whole,
      })
      expect(priceUsage("openai:gpt-6.2-sol", done.usage).costCents).toBe(238)
    })

    it("has no long-prompt share for a model priced flat", async () => {
      const done = (
        await collect(finished({ input_tokens: 900_000, output_tokens: 1 }), {
          ...request,
          model: "gpt-4.1",
        })
      ).at(-1)
      expect(done).toMatchObject({
        usage: { inputTokens: 900_000, longPrompt: none },
      })
    })

    it.each([
      [{ cached_tokens: 5 }, 2],
      [{ cached_tokens: 5, cache_write_tokens: 6 }, 10],
    ])(
      "refuses token details %j that exceed the %i input tokens they are part of",
      async (details, total) => {
        await expect(
          collect(
            finished({
              input_tokens: total,
              input_tokens_details: details,
              output_tokens: 1,
            })
          )
        ).rejects.toMatchObject({ code: "invalid_response", retryable: true })
      }
    )
  })

  it("rejects a multibyte oversized vendor request before transport", async () => {
    const { provider, stream } = setup([completed])
    await expect(
      collect(provider, { ...request, system: "🌍".repeat(70_000) })
    ).rejects.toMatchObject({
      code: "context_too_large",
      retryable: false,
    })
    expect(stream).not.toHaveBeenCalled()
  })

  it.each([
    [[], "invalid_response", true],
    [[textDelta("unfinished")], "invalid_response", true],
    [
      [{ type: "error", code: "rate_limit_exceeded", message: "secret" }],
      "rate_limited",
      true,
    ],
    [
      [
        terminal("response.failed", {
          error: { code: "invalid_api_key", message: "secret" },
          usage: null,
        }),
      ],
      "authentication",
      false,
    ],
    [
      [
        terminal("response.failed", {
          error: { code: "server_error", message: "secret" },
          usage: null,
        }),
      ],
      "transport",
      true,
    ],
    // A completed response always reports its usage.
    [
      [terminal("response.completed", { usage: null })],
      "invalid_response",
      true,
    ],
    // A call that never closed.
    [[callAdded(), completed], "invalid_response", true],
    // Two finished items in one place of the output.
    [[...callEvents(), callDone(), completed], "invalid_response", true],
    // A finished item with no place in the output.
    [
      [
        callAdded(),
        argumentsDelta(ARGUMENTS),
        {
          type: "response.output_item.done",
          item: finishedCall,
        },
        completed,
      ],
      "invalid_response",
      true,
    ],
  ])(
    "rejects malformed or failed streams without exposing vendor text",
    async (events, code, retryable) => {
      const { provider, stream } = setup(events as unknown[])
      const error = await collect(provider).catch((error: unknown) => error)
      expect(error).toMatchObject({ code, retryable })
      expect(String(error)).not.toContain("secret")
      expect(stream).toHaveBeenCalledOnce()
    }
  )

  it.each([
    ["max_output_tokens", "max_tokens"],
    ["content_filter", "refusal"],
  ])("normalizes incomplete terminal reason %s", async (reason, expected) => {
    const { provider } = setup([
      terminal("response.incomplete", { incomplete_details: { reason } }),
    ])
    expect(await collect(provider)).toEqual([
      { type: "usage", usage: used },
      { type: "done", stopReason: expected, usage: used },
    ])
  })

  it("refuses an incomplete response for a reason it does not know", async () => {
    const { provider } = setup([
      terminal("response.incomplete", {
        incomplete_details: { reason: "something_new" },
      }),
    ])
    await expect(collect(provider)).rejects.toMatchObject({
      code: "invalid_response",
    })
  })

  it("preserves refusal text and terminal reason", async () => {
    const { provider } = setup([
      {
        type: "response.refusal.delta",
        item_id: "msg_123",
        output_index: 0,
        content_index: 0,
        delta: "Cannot help",
        sequence_number: 1,
      },
      completed,
    ])
    expect(await collect(provider)).toMatchObject([
      { type: "text", delta: "Cannot help" },
      { type: "usage" },
      { type: "done", stopReason: "refusal" },
    ])
  })

  it("fails malformed tool JSON and mismatched final arguments", async () => {
    for (const [delta, final] of [
      ["{", "{"],
      ["{}", '{"other":1}'],
    ] as const) {
      const { provider } = setup([
        callAdded(),
        argumentsDelta(delta),
        callDone(0, final),
        completed,
      ])
      await expect(collect(provider)).rejects.toMatchObject({
        code: "invalid_response",
      })
    }
  })

  it("normalizes cancellation and rejects search before network activity", async () => {
    const abort = new AbortController()
    const { provider } = setup([completed], () => abort.abort("secret"))
    await expect(
      collect(provider, request, abort.signal)
    ).rejects.toMatchObject({ code: "aborted", retryable: false })
    // OpenAI's own search (`{ "type": "web_search" }`) is not wired: the
    // adapter refuses the capability rather than send a tool it cannot read.
    const untouched = setup([])
    await expect(
      collect(untouched.provider, {
        ...request,
        tools: [{ ...request.tools[0]!, name: "web.search" }],
      })
    ).rejects.toMatchObject({ code: "invalid_request", retryable: false })
    expect(untouched.stream).not.toHaveBeenCalled()
  })

  it("normalizes transport failure and never retries inside the adapter", async () => {
    const stream = vi.fn<ProviderTransport["stream"]>(async function* () {
      yield new Uint8Array()
      throw { status: 429, retryAfterMs: 2000, message: "secret" }
    })
    await expect(
      collect(new OpenAiProvider({ stream }, "test-key"))
    ).rejects.toMatchObject({
      code: "rate_limited",
      retryable: true,
      retryAfterMs: 2000,
      message: "Model provider rate limited.",
    })
    expect(stream).toHaveBeenCalledOnce()
  })

  it("uses explicit windows and defaults unknown bindings conservatively", () => {
    const { provider } = setup([])
    expect(provider.contextWindow("gpt-6.2-sol")).toBe(1_050_000)
    // Until OpenAI shuts it down on 2027-01-14.
    expect(provider.contextWindow("gpt-4.1")).toBe(1_047_576)
    expect(provider.contextWindow("gpt-future")).toBe(8192)
  })
})
