import type { ProviderEvent, ProviderRequest } from "./ai-provider.js"
import { AiProviderRegistry } from "./ai-provider-registry.js"
import { ProviderError, providerError } from "./provider-error.js"
import { StubProvider } from "./stub.js"
import { requestUsage } from "./token-usage.js"

const request: ProviderRequest = {
  model: "example",
  params: {},
  system: "Write a report.",
  messages: [{ role: "user", content: "Summarise this project." }],
  tools: [],
  maxOutputTokens: 100,
}

async function collect(events: AsyncIterable<ProviderEvent>) {
  const result: ProviderEvent[] = []
  for await (const event of events) result.push(event)
  return result
}

describe("StubProvider and model resolution", () => {
  it("produces byte-identical completions across provider bindings without credentials", async () => {
    const registry = new AiProviderRegistry([
      new StubProvider("anthropic"),
      new StubProvider("openai"),
    ])
    const run = (binding: string) => {
      const resolved = registry.resolve(binding)
      return collect(
        resolved.provider.run(
          { ...request, model: resolved.model },
          new AbortController().signal
        )
      )
    }
    const first = await run("anthropic:example")
    expect(await run("openai:example")).toEqual(first)
    expect(await run("anthropic:example")).toEqual(first)
    expect(first.at(-1)).toMatchObject({
      type: "done",
      usage: requestUsage({ inputTokens: 16, outputTokens: 16 }),
    })
    const changed = await collect(
      new StubProvider().run(
        { ...request, system: "Another prompt" },
        new AbortController().signal
      )
    )
    expect(changed[0]).not.toEqual(first[0])
  })

  it("refuses missing and unknown providers rather than silently falling back", () => {
    const registry = new AiProviderRegistry([])
    expect(() => registry.resolve("openai:example")).toThrow(ProviderError)
    expect(() => registry.resolve("other:example")).toThrow(ProviderError)
    expect(() => registry.resolve("example")).toThrow(ProviderError)
    expect(
      () => new AiProviderRegistry([new StubProvider(), new StubProvider()])
    ).toThrow("Duplicate")
  })

  it("proposes the fixture's tool call only when one is configured, a fresh copy each time", async () => {
    const draft = {
      title: "First draft",
      body: "A deterministic proposal.",
    }
    const provider = new StubProvider("openai", {
      toolCall: { name: "draft.write", input: draft },
    })
    const first = await collect(
      provider.run(request, new AbortController().signal)
    )
    const proposal = first.find((event) => event.type === "tool_call")
    expect(proposal).toMatchObject({ name: "draft.write", input: draft })
    expect(first.at(-1)).toMatchObject({ type: "done", stopReason: "tool_use" })
    if (proposal?.type === "tool_call")
      (proposal.input as Record<string, unknown>).body = "changed consumer copy"
    const second = await collect(
      provider.run(request, new AbortController().signal)
    )
    expect(second.find((event) => event.type === "tool_call")).toMatchObject({
      input: draft,
    })
    expect(
      (
        await collect(
          new StubProvider().run(request, new AbortController().signal)
        )
      ).some((event) => event.type === "tool_call")
    ).toBe(false)
  })

  it("cancels a delayed completion without leaking the caller's reason", async () => {
    const signal = new AbortController()
    const pending = collect(
      new StubProvider("openai", { delayMs: 1000 }).run(request, signal.signal)
    )
    signal.abort("secret abort reason")
    await expect(pending).rejects.toMatchObject({
      code: "aborted",
      retryable: false,
      message: "Model provider aborted.",
    })
  })

  it("supports deterministic failures without retries and configurable token usage", async () => {
    await expect(
      collect(
        new StubProvider("openai", { failureRate: 1 }).run(
          request,
          new AbortController().signal
        )
      )
    ).rejects.toMatchObject({ code: "transport", retryable: true })
    const events = await collect(
      new StubProvider("openai", { tokenCount: 42 }).run(
        request,
        new AbortController().signal
      )
    )
    expect(events.at(-1)).toMatchObject({
      usage: { inputTokens: 42, outputTokens: 42 },
    })
  })
})

describe("ProviderError boundary", () => {
  it.each([
    [{ status: 429, retryAfterMs: 3000 }, "rate_limited", true],
    [{ status: 401 }, "authentication", false],
    [{ status: 403 }, "authentication", false],
    [{ status: 400 }, "invalid_request", false],
    [{ status: 503 }, "transport", true],
    [{ timedOut: true }, "timeout", true],
    [{ aborted: true }, "aborted", false],
    [{ retryable: false }, "transport", false],
  ] as const)(
    "normalizes %j without copying vendor secrets",
    (details, code, retryable) => {
      const error = providerError(
        {
          ...details,
          body: "secret",
          message: "secret",
          headers: { authorization: "secret" },
        },
        new AbortController().signal
      )
      expect(error).toMatchObject({ code, retryable })
      expect(JSON.stringify(error)).not.toContain("secret")
      expect(error.message).not.toContain("secret")
      if ("retryAfterMs" in details)
        expect(error.retryAfterMs).toBe(details.retryAfterMs)
    }
  )
})

describe("StubProvider scripted turns", () => {
  const signal = () => new AbortController().signal
  const turns = [
    {
      deltas: ["Let me ", "look."],
      toolCalls: [{ name: "list_projects", input: { state: "active" } }],
    },
    { deltas: ["You have two."] },
  ]

  it("streams the turn a request has reached: one delta each, then its tool calls", async () => {
    const stub = new StubProvider("anthropic", { tokenCount: 7, turns })

    const first = await collect(stub.run(request, signal()))
    expect(first.map((event) => event.type)).toEqual([
      "text",
      "text",
      "tool_call",
      "done",
    ])
    expect(first[2]).toMatchObject({
      name: "list_projects",
      input: { state: "active" },
    })
    expect(first.at(-1)).toMatchObject({
      stopReason: "tool_use",
      usage: { inputTokens: 7, outputTokens: 7 },
    })

    const call = first[2] as Extract<ProviderEvent, { type: "tool_call" }>
    const answered: ProviderRequest = {
      ...request,
      messages: [
        ...request.messages,
        { role: "assistant", toolCalls: [call] },
        { role: "tool", callId: call.id, output: { projects: [] } },
      ],
    }
    const second = await collect(stub.run(answered, signal()))
    expect(second).toEqual([
      { type: "text", delta: "You have two." },
      expect.objectContaining({ type: "done", stopReason: "end_turn" }),
    ])
  })

  it("replays a turn for the same request, and answers later rounds with the last turn", async () => {
    const stub = new StubProvider("anthropic", { turns })
    expect(await collect(stub.run(request, signal()))).toEqual(
      await collect(stub.run(request, signal()))
    )

    const rounds = (count: number): ProviderRequest => ({
      ...request,
      messages: [
        ...request.messages,
        ...Array.from({ length: count }, (_, index) => [
          {
            role: "assistant" as const,
            toolCalls: [
              { id: `call-${index}`, name: "list_projects", input: {} },
            ],
          },
          { role: "tool" as const, callId: `call-${index}`, output: {} },
        ]).flat(),
      ],
    })
    const third = await collect(stub.run(rounds(3), signal()))
    expect(third[0]).toEqual({ type: "text", delta: "You have two." })
  })

  it("fails a turn where its script says: before anything, or after some text", async () => {
    const before = new StubProvider("anthropic", {
      turns: [
        { deltas: ["Never"], fail: { code: "transport", retryable: true } },
      ],
    })
    await expect(collect(before.run(request, signal()))).rejects.toMatchObject({
      code: "transport",
      retryable: true,
    })

    const after = new StubProvider("anthropic", {
      turns: [
        {
          deltas: ["Partial", " answer"],
          fail: { code: "rate_limited", retryable: true, afterDeltas: 1 },
        },
      ],
    })
    const seen: ProviderEvent[] = []
    await expect(
      (async () => {
        for await (const event of after.run(request, signal())) seen.push(event)
      })()
    ).rejects.toMatchObject({ code: "rate_limited" })
    expect(seen).toEqual([{ type: "text", delta: "Partial" }])
  })

  it("stops a slow turn when its call is aborted", async () => {
    const stub = new StubProvider("anthropic", {
      turns: [{ deltas: ["One", "Two"], delayMs: 10_000 }],
    })
    const abort = new AbortController()
    const running = collect(stub.run(request, abort.signal))
    abort.abort()
    await expect(running).rejects.toMatchObject({ code: "aborted" })
  })
})
