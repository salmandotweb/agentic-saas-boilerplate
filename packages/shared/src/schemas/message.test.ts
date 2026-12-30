import { describe, expect, it } from "vitest"

import { DEFAULT_PAGE_SIZE } from "../constants/app.js"
import { CHAT_STREAM_EVENT } from "../constants/enums.js"
import { DEFAULT_MODEL_BINDING } from "../constants/models.js"
import { newId } from "../types/ids.js"
import {
  applyChatPartEvent,
  CHAT_MESSAGE_MAX_LENGTH,
  type ChatPartEvent,
  chatStreamDataSchemas,
  listMessagesQuerySchema,
  type MessagePart,
  messageSchema,
  messageText,
  sendMessageSchema,
  sentMessageSchema,
  streamMessageQuerySchema,
} from "./message.js"

const CONVERSATION = newId("conv")
const SENT = {
  id: newId("msg"),
  workspace_id: newId("ws"),
  conversation_id: CONVERSATION,
  role: "user",
  state: "completed",
  parts: [{ type: "text", text: "Which projects are archived?" }],
  model: null,
  failure: null,
  input_tokens: null,
  output_tokens: null,
  reply_to: null,
  created_by: newId("usr"),
  created_at: "2026-09-21T10:00:00.000Z",
  completed_at: "2026-09-21T10:00:00.000Z",
} as const

const REPLY = {
  ...SENT,
  id: newId("msg"),
  role: "assistant",
  parts: [
    {
      type: "tool_call",
      id: "call_1",
      name: "list_projects",
      title: "Look up projects",
      input: { state: "archived" },
      state: "succeeded",
      summary: "Found 2 projects.",
    },
    { type: "text", text: "Two: Atlas and Borealis." },
  ],
  model: DEFAULT_MODEL_BINDING,
  input_tokens: 420,
  output_tokens: 18,
  reply_to: SENT.id,
  completed_at: "2026-09-21T10:00:04.000Z",
} as const

describe("messageSchema", () => {
  it("reads a Member's message and a reply with a tool call", () => {
    expect(messageSchema.parse(SENT)).toEqual(SENT)
    expect(messageSchema.parse(REPLY)).toEqual(REPLY)
  })

  it("reads a reply still queued: no parts, no usage, not settled", () => {
    const queued = {
      ...REPLY,
      state: "queued",
      parts: [],
      input_tokens: null,
      output_tokens: null,
      completed_at: null,
    }
    expect(messageSchema.parse(queued)).toEqual(queued)
  })

  it("refuses a state, a part or a key it does not know", () => {
    expect(messageSchema.safeParse({ ...SENT, state: "running" }).success).toBe(
      false
    )
    expect(
      messageSchema.safeParse({
        ...SENT,
        parts: [{ type: "image", url: "https://example.com/a.png" }],
      }).success
    ).toBe(false)
    expect(messageSchema.safeParse({ ...SENT, extra: 1 }).success).toBe(false)
  })
})

describe("sendMessageSchema", () => {
  it("takes the message's text, trimmed, and nothing else", () => {
    expect(sendMessageSchema.parse({ content: "  Hello  " })).toEqual({
      content: "Hello",
    })
    expect(
      sendMessageSchema.safeParse({ content: "Hello", model: "x" }).success
    ).toBe(false)
  })

  it("refuses an empty or overlong message in a full sentence", () => {
    const refused = (body: unknown) =>
      sendMessageSchema.safeParse(body).error?.issues[0]?.message
    expect(refused({ content: "   " })).toBe("Write a message.")
    // The sentence spells the constant out; keep the two together.
    expect(CHAT_MESSAGE_MAX_LENGTH).toBe(8_000)
    expect(refused({ content: "x".repeat(CHAT_MESSAGE_MAX_LENGTH + 1) })).toBe(
      "Keep the message under 8,000 characters."
    )
  })
})

describe("sentMessageSchema", () => {
  it("is the stored message beside its reply", () => {
    const sent = { message: SENT, reply: REPLY }
    expect(sentMessageSchema.parse(sent)).toEqual(sent)
  })
})

describe("listMessagesQuerySchema", () => {
  it("defaults the page size and refuses a parameter it does not know", () => {
    expect(listMessagesQuerySchema.parse({}).limit).toBe(DEFAULT_PAGE_SIZE)
    expect(listMessagesQuerySchema.safeParse({ page: "2" }).success).toBe(false)
  })
})

describe("streamMessageQuerySchema", () => {
  it("reads the position from the query string, absent for the whole reply", () => {
    expect(streamMessageQuerySchema.parse({})).toEqual({})
    expect(streamMessageQuerySchema.parse({ after: "12" })).toEqual({
      after: 12,
    })
  })

  it("refuses a negative or fractional position and an unknown parameter", () => {
    expect(streamMessageQuerySchema.safeParse({ after: "-1" }).success).toBe(
      false
    )
    expect(streamMessageQuerySchema.safeParse({ after: "1.5" }).success).toBe(
      false
    )
    expect(streamMessageQuerySchema.safeParse({ since: "1" }).success).toBe(
      false
    )
  })
})

describe("chatStreamDataSchemas", () => {
  it("has one schema for each event of the stream", () => {
    expect(Object.keys(chatStreamDataSchemas).sort()).toEqual(
      [...CHAT_STREAM_EVENT].sort()
    )
  })

  it("carries the settled message in done", () => {
    expect(chatStreamDataSchemas.done.parse({ message: REPLY })).toEqual({
      message: REPLY,
    })
  })

  it("lets a tool result only succeed or fail", () => {
    expect(
      chatStreamDataSchemas.tool_result.safeParse({
        id: "call_1",
        state: "running",
        summary: "",
      }).success
    ).toBe(false)
  })
})

describe("applyChatPartEvent", () => {
  const apply = (events: ChatPartEvent[]): MessagePart[] =>
    events.reduce<MessagePart[]>(applyChatPartEvent, [])

  it("joins text deltas into one part", () => {
    expect(
      apply([
        { event: "text", data: { delta: "Two: " } },
        { event: "text", data: { delta: "Atlas" } },
        { event: "text", data: { delta: "" } },
      ])
    ).toEqual([{ type: "text", text: "Two: Atlas" }])
  })

  it("opens a tool call as running and closes it with its result", () => {
    const call: ChatPartEvent = {
      event: "tool_call",
      data: {
        id: "call_1",
        name: "list_projects",
        title: "Look up projects",
        input: { state: "archived" },
      },
    }
    expect(apply([call])).toEqual([
      { ...REPLY.parts[0], state: "running", summary: null },
    ])
    expect(
      apply([
        call,
        {
          event: "tool_result",
          data: {
            id: "call_1",
            state: "succeeded",
            summary: "Found 2 projects.",
          },
        },
        { event: "text", data: { delta: "Two: Atlas and Borealis." } },
      ])
    ).toEqual(REPLY.parts)
  })

  it("starts a new text part after a tool call, and leaves its input alone", () => {
    const before: MessagePart[] = [{ type: "text", text: "Let me check." }]
    const after = applyChatPartEvent(before, {
      event: "tool_call",
      data: { id: "c", name: "t", title: "T", input: {} },
    })
    expect(before).toEqual([{ type: "text", text: "Let me check." }])
    expect(
      applyChatPartEvent(after, { event: "text", data: { delta: "Done." } })
    ).toHaveLength(3)
  })

  it("ignores a result for a call it never saw", () => {
    expect(
      apply([
        {
          event: "tool_result",
          data: { id: "ghost", state: "failed", summary: "No." },
        },
      ])
    ).toEqual([])
  })
})

describe("messageText", () => {
  it("is the text parts alone, a blank line between them", () => {
    expect(messageText(REPLY.parts)).toBe("Two: Atlas and Borealis.")
    expect(
      messageText([
        { type: "text", text: "First." },
        REPLY.parts[0],
        { type: "text", text: "Second." },
      ])
    ).toBe("First.\n\nSecond.")
    expect(messageText([])).toBe("")
  })
})
