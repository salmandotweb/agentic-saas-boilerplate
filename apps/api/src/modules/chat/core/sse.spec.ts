import { SSE_HEADERS, sseComment, sseEvent } from "./sse.js"

describe("sseEvent", () => {
  it("writes an event with its position and one line of JSON", () => {
    expect(sseEvent("text", { delta: "Hello" }, 7)).toBe(
      'event: text\nid: 7\ndata: {"delta":"Hello"}\n\n'
    )
  })

  it("leaves the position off an event that has none", () => {
    expect(sseEvent("done", { message: { id: "msg_1" } })).toBe(
      'event: done\ndata: {"message":{"id":"msg_1"}}\n\n'
    )
  })

  it("keeps a line break in the text inside the JSON, so it cannot end the event", () => {
    const frame = sseEvent("text", { delta: "one\n\ntwo\r\nthree" }, 1)
    expect(frame.split("\n\n")).toHaveLength(2)
    expect(JSON.parse(frame.split("\n")[2]!.slice("data: ".length))).toEqual({
      delta: "one\n\ntwo\r\nthree",
    })
  })
})

describe("sseComment", () => {
  it("writes a comment line no client reads, on one line", () => {
    expect(sseComment("keep-alive")).toBe(": keep-alive\n\n")
    expect(sseComment("a\nb\r\nc")).toBe(": a b c\n\n")
  })
})

describe("SSE_HEADERS", () => {
  it("say the response is a stream no cache or proxy may hold back", () => {
    expect(SSE_HEADERS).toEqual({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    })
  })
})
