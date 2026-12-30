import { describe, expect, it } from "vitest"

import { DEFAULT_PAGE_SIZE } from "../constants/app.js"
import { DEFAULT_MODEL_BINDING, MODEL_CHOICES } from "../constants/models.js"
import { newId } from "../types/ids.js"
import {
  CONVERSATION_TITLE_MAX_LENGTH,
  conversationSchema,
  createConversationSchema,
  listConversationsQuerySchema,
  updateConversationSchema,
} from "./conversation.js"

const SAMPLE = {
  id: newId("conv"),
  workspace_id: newId("ws"),
  title: "Release notes for the launch",
  model: DEFAULT_MODEL_BINDING,
  created_by: newId("usr"),
  created_at: "2026-09-21T10:00:00.000Z",
  updated_at: "2026-09-21T10:05:00.000Z",
} as const

describe("conversationSchema", () => {
  it("reads one as the API returns it", () => {
    expect(conversationSchema.parse(SAMPLE)).toEqual(SAMPLE)
  })

  it("reads one with no title yet, and one whose starter is gone", () => {
    const bare = { ...SAMPLE, title: null, created_by: null }
    expect(conversationSchema.parse(bare)).toEqual(bare)
  })

  it("refuses an id of another prefix and a key it does not know", () => {
    expect(
      conversationSchema.safeParse({ ...SAMPLE, id: newId("ws") }).success
    ).toBe(false)
    expect(conversationSchema.safeParse({ ...SAMPLE, extra: 1 }).success).toBe(
      false
    )
  })
})

describe("createConversationSchema", () => {
  it("takes nothing, a title, a model from the list, or both", () => {
    expect(createConversationSchema.parse({})).toEqual({})
    for (const { binding } of MODEL_CHOICES) {
      expect(
        createConversationSchema.parse({ title: "  Launch  ", model: binding })
      ).toEqual({ title: "Launch", model: binding })
    }
  })

  it("refuses an empty or overlong title, an unlisted model and an unknown key", () => {
    const refused = (body: unknown) =>
      createConversationSchema.safeParse(body).error?.issues[0]?.message
    expect(refused({ title: "   " })).toBe("Give the conversation a title.")
    // The sentence spells the constant out; keep the two together.
    expect(CONVERSATION_TITLE_MAX_LENGTH).toBe(120)
    expect(
      refused({ title: "x".repeat(CONVERSATION_TITLE_MAX_LENGTH + 1) })
    ).toBe("Keep the title under 120 characters.")
    expect(
      createConversationSchema.safeParse({ model: "anthropic:claude-2" })
        .success
    ).toBe(false)
    expect(createConversationSchema.safeParse({ id: SAMPLE.id }).success).toBe(
      false
    )
  })
})

describe("updateConversationSchema", () => {
  it("is a merge-patch: every key is optional, none is unknown", () => {
    expect(updateConversationSchema.parse({})).toEqual({})
    expect(updateConversationSchema.parse({ title: "Renamed" })).toEqual({
      title: "Renamed",
    })
    expect(
      updateConversationSchema.parse({ model: DEFAULT_MODEL_BINDING })
    ).toEqual({ model: DEFAULT_MODEL_BINDING })
    expect(
      updateConversationSchema.safeParse({ workspace_id: 1 }).success
    ).toBe(false)
  })

  it("cannot clear a title", () => {
    expect(updateConversationSchema.safeParse({ title: null }).success).toBe(
      false
    )
  })
})

describe("listConversationsQuerySchema", () => {
  it("defaults the page size and refuses a parameter it does not know", () => {
    expect(listConversationsQuerySchema.parse({}).limit).toBe(DEFAULT_PAGE_SIZE)
    expect(listConversationsQuerySchema.safeParse({ page: "2" }).success).toBe(
      false
    )
  })
})
