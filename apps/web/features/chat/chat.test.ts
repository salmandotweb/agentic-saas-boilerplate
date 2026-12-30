import type { Conversation } from "@acme/shared/schemas"
import { describe, expect, it } from "vitest"

import { MODEL_REFUSED } from "@/features/ai/generations"
import { ApiError, type CursorPage } from "@/lib/api"

import {
  composerRefusal,
  confirmName,
  conversationsState,
  conversationTitle,
  deleteFailure,
  FORMER_MEMBER,
  isInFlight,
  modelChoice,
  peopleOf,
  personName,
  renameRefusal,
  replyInFlight,
  retryableReply,
  startedBy,
  UNTITLED_CONVERSATION,
  withMessage,
  withoutConversation,
  withReplacedReply,
} from "./chat"
import {
  CHAT_VIEWER_ID,
  chatLimitDetail,
  chatLimitFixture,
  chatPeopleFixture,
  completedReplyFixture,
  conversationFixture,
  failedReplyFixture,
  queuedReplyFixture,
  stoppedReplyFixture,
  streamingReplyFixture,
  teammateConversationFixture,
  teammateMessageFixture,
  untitledConversationFixture,
  userMessageFixture,
} from "./fixtures"

/**
 * The chat pages' pure parts (scope 11): what a conversation and an author
 * are called, which reply is in flight and which may be tried again, what
 * the cached lists hold after a write, and where each refusal is said.
 */

const SAM = "usr_01j9xk3m4np6q7r8s9t0v1w2x4"

/** Two of the API's sentences for `409 invalid_state_transition`. */
const STILL_WRITING =
  "A reply is still being written. Stop it or wait, then send another message."
const NOT_RETRYABLE =
  "Only the conversation's last reply can be tried again, and only once it has failed or been stopped."

/** `403 plan_limit_reached` on the month's allowance, as `lib/api.ts` reads it. */
function limitRefusal(): ApiError {
  return new ApiError(
    403,
    "plan_limit_reached",
    chatLimitDetail,
    "req_1",
    [],
    null,
    { ...chatLimitFixture }
  )
}

/** `422 validation_failed` naming each field it refused. */
function fieldRefusal(
  ...errors: NonNullable<ConstructorParameters<typeof ApiError>[4]>
): ApiError {
  return new ApiError(422, "validation_failed", "Invalid.", "req_4", errors)
}

function pages(...data: Conversation[][]) {
  return {
    pages: data.map((each, index): CursorPage<Conversation> => ({
      data: each,
      next_cursor: index < data.length - 1 ? `cursor-${index}` : null,
      has_more: index < data.length - 1,
    })),
    pageParams: data.map((_, index) =>
      index === 0 ? null : `cursor-${index - 1}`
    ),
  }
}

describe("a conversation's name", () => {
  it("is its title, or a placeholder before its first message gives it one", () => {
    expect(conversationTitle(conversationFixture)).toBe(
      "Which projects are still active?"
    )
    expect(conversationTitle({ title: null })).toBe(UNTITLED_CONVERSATION)
  })

  it("is typed to confirm a delete without the ellipsis a cut title ends in", () => {
    expect(confirmName({ title: "Draft the release notes and keep…" })).toBe(
      "Draft the release notes and keep"
    )
    expect(confirmName(conversationFixture)).toBe(
      "Which projects are still active?"
    )
    expect(confirmName({ title: null })).toBe(UNTITLED_CONVERSATION)
    expect(confirmName({ title: "…" })).toBe(UNTITLED_CONVERSATION)
  })
})

describe("who a message or a conversation is from", () => {
  it("takes only the Members' names", () => {
    expect(chatPeopleFixture).toEqual({
      [CHAT_VIEWER_ID]: "Ada Okafor",
      [SAM]: "Sam Reyes",
    })
    expect(peopleOf([])).toEqual({})
  })

  it("says You for the reader, a Member's name, and a former member otherwise", () => {
    expect(personName(CHAT_VIEWER_ID, chatPeopleFixture, CHAT_VIEWER_ID)).toBe(
      "You"
    )
    expect(personName(SAM, chatPeopleFixture, CHAT_VIEWER_ID)).toBe("Sam Reyes")
    expect(personName(null, chatPeopleFixture, CHAT_VIEWER_ID)).toBe(
      FORMER_MEMBER
    )
    expect(personName("usr_gone", chatPeopleFixture, CHAT_VIEWER_ID)).toBe(
      FORMER_MEMBER
    )
  })

  it("says who started a conversation as a line", () => {
    const from = (created_by: string | null) =>
      startedBy({ created_by }, chatPeopleFixture, CHAT_VIEWER_ID)
    expect(from(CHAT_VIEWER_ID)).toBe("Started by you")
    expect(from(SAM)).toBe("Started by Sam Reyes")
    expect(from(null)).toBe("Started by a former member")
    expect(from("usr_gone")).toBe("Started by a former member")
  })
})

describe("the model on offer", () => {
  it("is the binding when the list has it, and null when it no longer does", () => {
    expect(modelChoice("anthropic:claude-opus-5-6")).toBe(
      "anthropic:claude-opus-5-6"
    )
    expect(modelChoice("anthropic:claude-2")).toBeNull()
    // Offered once: a conversation that still names one keeps its binding
    // and is asked to choose again.
    expect(modelChoice("openai:gpt-4.1")).toBeNull()
    expect(modelChoice("anthropic:claude-opus-5")).toBeNull()
  })
})

describe("the reply in flight", () => {
  it("is a queued or streaming reply, never a Member's message or a settled one", () => {
    expect(isInFlight(queuedReplyFixture)).toBe(true)
    expect(isInFlight(streamingReplyFixture)).toBe(true)
    expect(isInFlight(completedReplyFixture)).toBe(false)
    expect(isInFlight(stoppedReplyFixture)).toBe(false)
    expect(isInFlight(failedReplyFixture)).toBe(false)
    expect(isInFlight(userMessageFixture)).toBe(false)
  })

  it("is found wherever it stands, and null when every reply has settled", () => {
    expect(replyInFlight([userMessageFixture, streamingReplyFixture])).toBe(
      streamingReplyFixture
    )
    expect(
      replyInFlight([userMessageFixture, completedReplyFixture])
    ).toBeNull()
    expect(replyInFlight([])).toBeNull()
  })
})

describe("the reply Try again is offered on", () => {
  it("is the conversation's last message, when it failed or was stopped", () => {
    expect(retryableReply([userMessageFixture, failedReplyFixture])).toBe(
      failedReplyFixture
    )
    expect(retryableReply([userMessageFixture, stoppedReplyFixture])).toBe(
      stoppedReplyFixture
    )
  })

  it("is none for a finished or running reply, or one that is no longer last", () => {
    expect(
      retryableReply([userMessageFixture, completedReplyFixture])
    ).toBeNull()
    expect(retryableReply([userMessageFixture, queuedReplyFixture])).toBeNull()
    expect(
      retryableReply([
        userMessageFixture,
        failedReplyFixture,
        teammateMessageFixture,
        completedReplyFixture,
      ])
    ).toBeNull()
    expect(retryableReply([userMessageFixture])).toBeNull()
    expect(retryableReply([])).toBeNull()
  })
})

describe("the transcript after a write", () => {
  it("puts a message in its place, or at the end when it is new", () => {
    const settled = { ...streamingReplyFixture, state: "completed" as const }
    expect(
      withMessage([userMessageFixture, streamingReplyFixture], settled)
    ).toEqual([userMessageFixture, settled])
    expect(withMessage([userMessageFixture], queuedReplyFixture)).toEqual([
      userMessageFixture,
      queuedReplyFixture,
    ])
    expect(withMessage(undefined, userMessageFixture)).toEqual([
      userMessageFixture,
    ])
  })

  it("puts the new reply where the one it replaces stood", () => {
    expect(
      withReplacedReply(
        [userMessageFixture, failedReplyFixture],
        failedReplyFixture.id,
        queuedReplyFixture
      )
    ).toEqual([userMessageFixture, queuedReplyFixture])
    // Answered twice: still held once.
    expect(
      withReplacedReply(
        [userMessageFixture, queuedReplyFixture],
        failedReplyFixture.id,
        queuedReplyFixture
      )
    ).toEqual([userMessageFixture, queuedReplyFixture])
  })
})

describe("the conversations list after a write", () => {
  const first = conversationFixture
  const second = teammateConversationFixture
  const third = untitledConversationFixture

  it("drops a deleted conversation from whichever page had it", () => {
    const after = withoutConversation(pages([first, second], [third]), third.id)
    expect(after?.pages.map((page) => page.data)).toEqual([[first, second], []])
    // The cursor the next page follows is left as it was.
    expect(after?.pages[0]?.next_cursor).toBe("cursor-0")
    expect(withoutConversation(undefined, third.id)).toBeUndefined()
  })

  it("is failed, never empty, when its read failed with nothing to show", () => {
    expect(conversationsState({ data: undefined, isError: true })).toBe(
      "failed"
    )
    expect(conversationsState({ data: pages([]), isError: false })).toBe(
      "empty"
    )
    expect(conversationsState({ data: pages([first]), isError: true })).toBe(
      "ready"
    )
  })
})

describe("where a refused message is said", () => {
  it("says nothing when nothing was refused", () => {
    expect(composerRefusal(null)).toEqual({
      planLimit: null,
      unavailable: false,
      serverErrors: {},
      failure: null,
    })
  })

  it("names the month's allowance as the plan limit", () => {
    const refusal = composerRefusal(limitRefusal())
    expect(refusal.planLimit).toEqual(chatLimitFixture)
    expect(refusal.failure).toBeNull()
  })

  it("explains a model this deployment cannot run in a notice of its own", () => {
    const refusal = composerRefusal(
      new ApiError(409, "provider_unavailable", "No provider.", "req_2")
    )
    expect(refusal).toMatchObject({ unavailable: true, failure: null })
  })

  it("says which state a request met in the API's own sentence", () => {
    for (const detail of [STILL_WRITING, NOT_RETRYABLE]) {
      const refusal = composerRefusal(
        new ApiError(409, "invalid_state_transition", detail, "req_3")
      )
      expect(refusal).toEqual({
        planLimit: null,
        unavailable: false,
        serverErrors: {},
        failure: detail,
      })
    }
  })

  it("puts a 422 under its field, and a refused model in the reader's words", () => {
    const refusal = composerRefusal(
      fieldRefusal(
        { path: "content", message: "Write a message." },
        { path: "model", message: "Invalid option." }
      )
    )
    expect(refusal.serverErrors).toEqual({
      content: "Write a message.",
      model: MODEL_REFUSED,
    })
    expect(refusal.failure).toBeNull()
  })

  it("says anything else above the button", () => {
    const refusal = composerRefusal(
      new ApiError(503, "upstream_unavailable", "Try again shortly.", "req_5")
    )
    expect(refusal.failure).toBe("Try again shortly.")
    expect(refusal.serverErrors).toEqual({})
  })
})

describe("where a refused rename or delete is said", () => {
  it("puts the title's 422 under the title, anything else above the buttons", () => {
    expect(renameRefusal(null)).toEqual({ titleError: null, failure: null })
    expect(
      renameRefusal(
        fieldRefusal({
          path: "title",
          message: "Give the conversation a title.",
        })
      )
    ).toEqual({ titleError: "Give the conversation a title.", failure: null })
    expect(
      renameRefusal(new ApiError(403, "forbidden", "Members only.", "req_7"))
    ).toEqual({ titleError: null, failure: "Members only." })
  })

  it("says why a delete was refused in the API's own sentence", () => {
    expect(deleteFailure(null)).toBeNull()
    expect(
      deleteFailure(
        new ApiError(409, "invalid_state_transition", STILL_WRITING, "req_8")
      )
    ).toBe(STILL_WRITING)
    expect(
      deleteFailure(new ApiError(403, "forbidden", "Members only.", "req_9"))
    ).toBe("Members only.")
  })
})
