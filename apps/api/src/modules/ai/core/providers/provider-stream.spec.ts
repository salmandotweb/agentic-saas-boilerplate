import { afterEach, describe, expect, it, vi } from "vitest"

import { MAX_SSE_FRAME_CHARACTERS } from "./provider-config.js"
import {
  decodeToolName,
  encodeToolName,
  providerEvents,
  serverEvents,
} from "./provider-stream.js"

async function* bytes(text: string, size = 1) {
  const encoded = new TextEncoder().encode(text)
  for (let i = 0; i < encoded.length; i += size) {
    yield encoded.subarray(i, i + size)
  }
}

async function collect(
  source: AsyncIterable<Uint8Array>,
  signal = new AbortController().signal
) {
  const events = []
  for await (const event of serverEvents(source, signal)) events.push(event)
  return events
}

describe("provider SSE parsing", () => {
  it("preserves fragmented UTF-8, CRLF, multiple data fields and resets event names", async () => {
    await expect(
      collect(
        bytes(
          ": ping\r\nevent: delta\r\ndata: café 🚀\r\ndata: next\r\n\r\ndata: second\r\n\r\n"
        )
      )
    ).resolves.toEqual([
      { event: "delta", data: "café 🚀\nnext" },
      { event: "message", data: "second" },
    ])
  })

  it("accepts bare CR and LF line endings and ignores non-data fields", async () => {
    await expect(
      collect(bytes("id: 1\rretry: 200\rdata: one\r\rdata: two\n\n"))
    ).resolves.toEqual([
      { event: "message", data: "one" },
      { event: "message", data: "two" },
    ])
  })

  it.each(["data: incomplete", "data: incomplete\n"])(
    "rejects unfinished frames %j",
    async (value) => {
      await expect(collect(bytes(value))).rejects.toMatchObject({
        code: "invalid_response",
        retryable: true,
      })
    }
  )

  it("rejects invalid UTF-8 and oversized frames", async () => {
    async function* invalid() {
      yield Uint8Array.of(0xff)
    }
    await expect(collect(invalid())).rejects.toMatchObject({
      code: "invalid_response",
    })
    await expect(
      collect(bytes(`data: ${"x".repeat(MAX_SSE_FRAME_CHARACTERS)}\n\n`, 4096))
    ).rejects.toMatchObject({ code: "invalid_response" })
  })

  it("never exposes an abort reason", async () => {
    const abort = new AbortController()
    abort.abort("secret")
    await expect(
      collect(bytes("data: no\n\n"), abort.signal)
    ).rejects.toMatchObject({
      code: "aborted",
      message: "Model provider aborted.",
    })
  })
})

describe("provider event silence timeout", () => {
  afterEach(() => vi.useRealTimers())

  function openWithDelays(delays: number[], observed: AbortSignal[]) {
    return async function* (signal: AbortSignal) {
      observed.push(signal)
      for (const delay of delays) {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(done, delay)
          function done() {
            signal.removeEventListener("abort", abort)
            resolve()
          }
          function abort() {
            clearTimeout(timer)
            reject(new Error("private transport abort"))
          }
          signal.addEventListener("abort", abort, { once: true })
        })
        yield new TextEncoder().encode('data: {"type":"ping"}\n\n')
      }
    }
  }

  it("resets at each event so an active stream can exceed the silence timeout", async () => {
    vi.useFakeTimers()
    const signals: AbortSignal[] = []
    const iterator = providerEvents(
      openWithDelays([80, 80], signals),
      new AbortController().signal,
      100
    )[Symbol.asyncIterator]()
    const first = iterator.next()
    await vi.advanceTimersByTimeAsync(80)
    expect(await first).toMatchObject({
      done: false,
      value: { data: '{"type":"ping"}' },
    })
    const second = iterator.next()
    await vi.advanceTimersByTimeAsync(80)
    expect(await second).toMatchObject({ done: false })
    expect(await iterator.next()).toMatchObject({ done: true })
    expect(signals[0]!.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it("aborts a pending HTTP read on genuine silence with a retryable timeout", async () => {
    vi.useFakeTimers()
    const signals: AbortSignal[] = []
    const iterator = providerEvents(
      openWithDelays([150], signals),
      new AbortController().signal,
      100
    )[Symbol.asyncIterator]()
    const failure = expect(iterator.next()).rejects.toMatchObject({
      code: "timeout",
      retryable: true,
      message: "Model provider timeout.",
    })
    await vi.advanceTimersByTimeAsync(100)
    await failure
    expect(signals[0]!.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it("keeps caller cancellation distinct and removes its listener", async () => {
    vi.useFakeTimers()
    const abort = new AbortController()
    const remove = vi.spyOn(abort.signal, "removeEventListener")
    const iterator = providerEvents(
      openWithDelays([150], []),
      abort.signal,
      100
    )[Symbol.asyncIterator]()
    const failure = expect(iterator.next()).rejects.toMatchObject({
      code: "aborted",
      retryable: false,
    })
    abort.abort("secret")
    await failure
    expect(remove).toHaveBeenCalledWith("abort", expect.any(Function))
    expect(vi.getTimerCount()).toBe(0)
  })

  it("cleans up its timer and aborts transport when a consumer stops early", async () => {
    vi.useFakeTimers()
    const signals: AbortSignal[] = []
    const iterator = providerEvents(
      openWithDelays([10, 10], signals),
      new AbortController().signal,
      100
    )[Symbol.asyncIterator]()
    const first = iterator.next()
    await vi.advanceTimersByTimeAsync(10)
    await first
    await iterator.return?.()
    expect(signals[0]!.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe("provider tool names", () => {
  it("reversibly encodes periods without collisions or unsafe vendor characters", () => {
    const names = [
      "draft.write",
      "draft_write",
      "tool_draft.write",
      "project.read",
    ]
    const encoded = names.map(encodeToolName)
    expect(new Set(encoded).size).toBe(names.length)
    for (const name of encoded) expect(name).toMatch(/^[A-Za-z0-9_-]{1,64}$/)
    expect(encoded.map(decodeToolName)).toEqual(names)
  })

  it("leaves unknown unencoded calls available for executor refusal and rejects malformed encodings", () => {
    expect(decodeToolName("undeclared")).toBe("undeclared")
    expect(() => decodeToolName("tool_%%%")).toThrow(
      "Model provider invalid response."
    )
    expect(() => encodeToolName("x".repeat(64))).toThrow(
      "Model provider invalid request."
    )
  })
})
