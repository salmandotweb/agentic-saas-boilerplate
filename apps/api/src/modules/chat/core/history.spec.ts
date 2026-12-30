import type { MessagePart } from "@acme/shared/schemas"

import {
  type HistoryMessage,
  historyMessages,
  titleFromMessage,
} from "./history.js"

const text = (value: string): MessagePart => ({ type: "text", text: value })
const toolCall: MessagePart = {
  type: "tool_call",
  id: "call-1",
  name: "list_projects",
  title: "Looked up projects",
  input: { state: "active" },
  state: "succeeded",
  summary: "Found 2 projects",
}
const user = (...parts: MessagePart[]): HistoryMessage => ({
  role: "user",
  parts,
})
const assistant = (...parts: MessagePart[]): HistoryMessage => ({
  role: "assistant",
  parts,
})

describe("historyMessages", () => {
  it("gives the model each message's text, oldest first", () => {
    expect(
      historyMessages([
        user(text("Which projects are active?")),
        assistant(text("Two are.")),
        user(text("  Name them.  ")),
      ])
    ).toEqual([
      { role: "user", content: "Which projects are active?" },
      { role: "assistant", content: "Two are." },
      { role: "user", content: "Name them." },
    ])
  })

  it("replays an earlier reply's text, not its tool calls", () => {
    expect(
      historyMessages([
        user(text("Which projects are active?")),
        assistant(text("Let me look."), toolCall, text("Two are.")),
      ])
    ).toEqual([
      { role: "user", content: "Which projects are active?" },
      { role: "assistant", content: "Let me look.\n\nTwo are." },
    ])
  })

  it("leaves out a message with no text: a reply that failed before it wrote any", () => {
    expect(
      historyMessages([
        user(text("First.")),
        assistant(),
        assistant(toolCall),
        assistant(text("   ")),
        user(text("Second.")),
      ])
    ).toEqual([
      { role: "user", content: "First." },
      { role: "user", content: "Second." },
    ])
  })

  it("drops replies that open the window, so the first message is a member's", () => {
    expect(
      historyMessages([
        assistant(text("An answer whose question fell outside the window.")),
        assistant(text("Another.")),
        user(text("A question.")),
        assistant(text("Its answer.")),
      ])
    ).toEqual([
      { role: "user", content: "A question." },
      { role: "assistant", content: "Its answer." },
    ])
    expect(historyMessages([assistant(text("Alone."))])).toEqual([])
    expect(historyMessages([])).toEqual([])
  })
})

describe("titleFromMessage", () => {
  it("is the message's first line with its spaces tidied", () => {
    expect(
      titleFromMessage("  Which   projects\tare active? \nAnd more.", 60)
    ).toBe("Which projects are active?")
    expect(titleFromMessage("\n\n  \nSecond line first.", 60)).toBe(
      "Second line first."
    )
  })

  it("cuts a long line at a word, within the limit, with an ellipsis", () => {
    const title = titleFromMessage(
      "Please summarise everything that happened across all of our projects this quarter",
      60
    )
    expect(title.length).toBeLessThanOrEqual(60)
    expect(title.endsWith("…")).toBe(true)
    expect(title).toBe(
      "Please summarise everything that happened across all of…"
    )
  })

  it("cuts a line with no space to break at mid-word", () => {
    const title = titleFromMessage("x".repeat(200), 60)
    expect(title).toBe(`${"x".repeat(59)}…`)
  })

  it("is empty for a message with no text", () => {
    expect(titleFromMessage("  \n \t ", 60)).toBe("")
  })
})
