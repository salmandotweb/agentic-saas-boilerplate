import { partsOfStoredStream } from "./stored-stream.js"

const call = {
  id: "call-1",
  name: "list_projects",
  title: "Looked up projects",
  input: { state: "active" },
}

describe("partsOfStoredStream", () => {
  it("is nothing for a stream with no events", () => {
    expect(partsOfStoredStream([])).toEqual([])
  })

  it("joins the text and keeps each tool call where it happened", () => {
    expect(
      partsOfStoredStream([
        { kind: "text", payload: { delta: "Let me " } },
        { kind: "text", payload: { delta: "look." } },
        { kind: "tool_call", payload: call },
        {
          kind: "tool_result",
          payload: {
            id: "call-1",
            state: "succeeded",
            summary: "Found 2 projects",
          },
        },
        { kind: "text", payload: { delta: "Two are active." } },
      ])
    ).toEqual([
      { type: "text", text: "Let me look." },
      {
        type: "tool_call",
        ...call,
        state: "succeeded",
        summary: "Found 2 projects",
      },
      { type: "text", text: "Two are active." },
    ])
  })

  it("leaves a tool call with no result running, for its caller to close", () => {
    expect(partsOfStoredStream([{ kind: "tool_call", payload: call }])).toEqual(
      [
        expect.objectContaining({
          type: "tool_call",
          id: "call-1",
          state: "running",
        }),
      ]
    )
  })

  it("starts over at a reset, as a page does", () => {
    expect(
      partsOfStoredStream([
        { kind: "text", payload: { delta: "A first try" } },
        { kind: "tool_call", payload: call },
        { kind: "reset", payload: {} },
        { kind: "text", payload: { delta: "A second try" } },
      ])
    ).toEqual([{ type: "text", text: "A second try" }])
  })

  it("leaves out an event it cannot read, and keeps the rest", () => {
    expect(
      partsOfStoredStream([
        { kind: "text", payload: { delta: "Kept." } },
        { kind: "text", payload: { words: "not a delta" } },
        { kind: "tool_call", payload: { id: "call-2" } },
        { kind: "something_new", payload: { delta: " Ignored." } },
        { kind: "text", payload: null },
        { kind: "text", payload: { delta: " Also kept." } },
      ])
    ).toEqual([{ type: "text", text: "Kept. Also kept." }])
  })
})
