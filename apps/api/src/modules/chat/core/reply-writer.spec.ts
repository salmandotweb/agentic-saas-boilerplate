import { ReplyWriter, type WrittenChunk } from "./reply-writer.js"

const FLUSH_MS = 200

function setup(lastSeq = 0) {
  const stored: WrittenChunk[][] = []
  const failures: unknown[] = []
  let failWith: Error | undefined
  const writer = new ReplyWriter(
    lastSeq,
    FLUSH_MS,
    async (batch) => {
      if (failWith) throw failWith
      stored.push(batch)
    },
    (error) => failures.push(error)
  )
  return {
    writer,
    stored,
    failures,
    failNextWrite: (error: Error) => {
      failWith = error
    },
  }
}

const toolCall = {
  event: "tool_call" as const,
  data: {
    id: "call-1",
    name: "list_projects",
    title: "Looked up projects",
    input: { state: "active" },
  },
}
const toolResult = {
  event: "tool_result" as const,
  data: {
    id: "call-1",
    state: "succeeded" as const,
    summary: "Found 2 projects",
  },
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe("ReplyWriter", () => {
  it("gathers text for the flush interval and stores it as one event", async () => {
    const { writer, stored } = setup()

    await writer.emit({ event: "text", data: { delta: "Hel" } })
    await writer.emit({ event: "text", data: { delta: "lo, " } })
    await writer.emit({ event: "text", data: { delta: "world." } })
    expect(stored).toEqual([])
    expect(writer.parts).toEqual([{ type: "text", text: "Hello, world." }])

    await vi.advanceTimersByTimeAsync(FLUSH_MS)

    expect(stored).toEqual([
      [{ seq: 1, kind: "text", payload: { delta: "Hello, world." } }],
    ])
    // The next interval starts with the next text.
    await writer.emit({ event: "text", data: { delta: " Again." } })
    await vi.advanceTimersByTimeAsync(FLUSH_MS)
    expect(stored[1]).toEqual([
      { seq: 2, kind: "text", payload: { delta: " Again." } },
    ])
  })

  it("stores a tool call at once, after the text that came before it, in order", async () => {
    const { writer, stored } = setup()

    await writer.emit({ event: "text", data: { delta: "Let me look." } })
    await writer.emit(toolCall)

    expect(stored).toEqual([
      [
        { seq: 1, kind: "text", payload: { delta: "Let me look." } },
        { seq: 2, kind: "tool_call", payload: toolCall.data },
      ],
    ])
    await writer.emit(toolResult)
    expect(stored[1]).toEqual([
      { seq: 3, kind: "tool_result", payload: toolResult.data },
    ])
    expect(writer.parts).toEqual([
      { type: "text", text: "Let me look." },
      {
        type: "tool_call",
        ...toolCall.data,
        state: "succeeded",
        summary: "Found 2 projects",
      },
    ])
    // The timer the text started has nothing left to store.
    await vi.advanceTimersByTimeAsync(FLUSH_MS)
    expect(stored).toHaveLength(2)
  })

  it("numbers its events after the last one already stored", async () => {
    const { writer, stored } = setup(41)

    await writer.emit(toolCall)

    expect(stored[0]![0]!.seq).toBe(42)
  })

  it("has written nothing until the model has said something", async () => {
    const { writer, stored } = setup()
    expect(writer.wrote).toBe(false)

    await writer.emit({ event: "text", data: { delta: "" } })
    expect(writer.wrote).toBe(false)
    expect(writer.parts).toEqual([])

    await writer.emit({ event: "text", data: { delta: "H" } })
    expect(writer.wrote).toBe(true)
    await writer.close()
    // Text still gathered when the reply settles is carried by the message.
    expect(stored).toEqual([])
    expect(writer.parts).toEqual([{ type: "text", text: "H" }])
  })

  it("stores what is waiting on flush, and waits for the write", async () => {
    const { writer, stored } = setup()

    await writer.emit({ event: "text", data: { delta: "Now." } })
    await writer.flush()

    expect(stored).toEqual([
      [{ seq: 1, kind: "text", payload: { delta: "Now." } }],
    ])
    await vi.advanceTimersByTimeAsync(FLUSH_MS)
    expect(stored).toHaveLength(1)
  })

  it("reports a failed write once, keeps it, and refuses every event after it", async () => {
    const { writer, stored, failures, failNextWrite } = setup()
    const broken = new Error("connection lost")
    failNextWrite(broken)

    await writer.emit({ event: "text", data: { delta: "Lost." } })
    await vi.advanceTimersByTimeAsync(FLUSH_MS)

    expect(failures).toEqual([broken])
    expect(writer.failure).toEqual({ error: broken })
    await expect(
      writer.emit({ event: "text", data: { delta: "More." } })
    ).rejects.toBe(broken)
    await expect(writer.emit(toolCall)).rejects.toBe(broken)
    await writer.close()
    expect(failures).toHaveLength(1)
    expect(stored).toEqual([])
  })

  it("fails the tool call whose own write failed", async () => {
    const { writer, failures, failNextWrite } = setup()
    const broken = new Error("connection lost")
    failNextWrite(broken)

    await expect(writer.emit(toolCall)).rejects.toBe(broken)
    expect(failures).toEqual([broken])
  })
})
