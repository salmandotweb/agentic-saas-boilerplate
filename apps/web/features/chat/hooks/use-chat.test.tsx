import { IDEMPOTENCY_KEY_HEADER } from "@acme/shared/constants"
import type { ModelChoice } from "@acme/shared/constants/models"
import type { Conversation, Message, SentMessage } from "@acme/shared/schemas"
import {
  QueryClient,
  QueryClientProvider,
  useInfiniteQuery,
} from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError, type CursorPage } from "@/lib/api"

import { CONVERSATIONS_PAGE_SIZE } from "../chat"
import {
  chatLimitDetail,
  chatLimitFixture,
  completedReplyFixture,
  conversationFixture,
  failedReplyFixture,
  queuedReplyFixture,
  streamingReplyFixture,
  teammateConversationFixture,
  teammateMessageFixture,
  untitledConversationFixture,
  userMessageFixture,
} from "../fixtures"
import { chatKeys } from "../keys"
import {
  conversationsOptions,
  useCancelReply,
  useDeleteConversation,
  useRetryReply,
  useSendMessage,
  useStartConversation,
  useUpdateConversation,
} from "./use-chat"

/**
 * The chat writes (scope 11), at the `lib/api.ts` boundary: what each one
 * asks the API, the `Idempotency-Key` it carries — the same one when the
 * same request is tried again, a new one for the next — and what the cached
 * conversations and messages hold afterwards.
 */

const client = vi.hoisted(() => ({
  apiData: vi.fn(),
  apiPage: vi.fn(),
  api: vi.fn(),
}))

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  apiData: client.apiData,
  apiPage: client.apiPage,
  api: client.api,
}))

const WORKSPACE = conversationFixture.workspace_id
const CONVERSATION = conversationFixture.id

/** What `POST …/messages` answers: the stored message and its queued reply. */
const SENT: SentMessage = {
  message: userMessageFixture,
  reply: queuedReplyFixture,
}

function page(
  data: Conversation[],
  next: string | null = null
): CursorPage<Conversation> {
  return { data, next_cursor: next, has_more: next !== null }
}

/** `403 plan_limit_reached` on the month's allowance. */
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

let queryClient: QueryClient

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
}

/** The `Idempotency-Key` the `call`th request to `apiData` carried, from 0. */
function keyOf(call: number): unknown {
  const init = client.apiData.mock.calls[call]?.[1] as
    { headers?: Record<string, string> } | undefined
  return init?.headers?.[IDEMPOTENCY_KEY_HEADER]
}

/** The path the `call`th request to `apiData` went to, from 0. */
const pathOf = (call: number): unknown => client.apiData.mock.calls[call]?.[0]

beforeEach(() => {
  queryClient = new QueryClient({
    // What a page already holds stays put: only the writes under test read.
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  client.apiData.mockReset()
  client.apiPage.mockReset()
  client.api.mockReset()
})

afterEach(() => {
  queryClient.clear()
})

describe("conversationsOptions", () => {
  it("starts from the server's first page and reads older ones after its cursor", async () => {
    client.apiPage.mockResolvedValue(page([untitledConversationFixture]))
    const { result } = renderHook(
      () =>
        useInfiniteQuery(
          conversationsOptions(
            WORKSPACE,
            page([conversationFixture, teammateConversationFixture], "cursor-1")
          )
        ),
      { wrapper }
    )

    // Nothing is read again on arrival.
    expect(client.apiPage).not.toHaveBeenCalled()
    expect(result.current.hasNextPage).toBe(true)

    await act(async () => {
      await result.current.fetchNextPage()
    })

    expect(client.apiPage).toHaveBeenCalledExactlyOnceWith(
      `/workspaces/${WORKSPACE}/conversations`,
      expect.objectContaining({
        cursor: "cursor-1",
        limit: CONVERSATIONS_PAGE_SIZE,
      })
    )
    // The query tells its readers on the next tick.
    await waitFor(() =>
      expect(result.current.data.pages.flatMap((each) => each.data)).toEqual([
        conversationFixture,
        teammateConversationFixture,
        untitledConversationFixture,
      ])
    )
    expect(result.current.hasNextPage).toBe(false)
  })
})

describe("useStartConversation", () => {
  const FIRST = { content: "Which projects are still active?" }
  const OPUS: ModelChoice = "anthropic:claude-opus-5-6"
  const GPT: ModelChoice = "openai:gpt-6.2-sol"
  /** The conversation `POST …/conversations` answers, on the model asked for. */
  const made = (model: ModelChoice): Conversation => ({
    ...untitledConversationFixture,
    id: CONVERSATION,
    model,
  })
  const MADE = made(OPUS)

  it("makes a conversation on the chosen model, then sends its first message", async () => {
    client.apiData.mockResolvedValueOnce(made(GPT)).mockResolvedValueOnce(SENT)
    const { result } = renderHook(() => useStartConversation(WORKSPACE), {
      wrapper,
    })

    let started: unknown
    await act(async () => {
      started = await result.current.mutateAsync({ ...FIRST, model: GPT })
    })

    expect(client.apiData).toHaveBeenCalledTimes(2)
    expect(client.apiData).toHaveBeenNthCalledWith(
      1,
      `/workspaces/${WORKSPACE}/conversations`,
      {
        method: "POST",
        body: { model: GPT },
        headers: { [IDEMPOTENCY_KEY_HEADER]: expect.any(String) },
      }
    )
    expect(client.apiData).toHaveBeenNthCalledWith(
      2,
      `/conversations/${CONVERSATION}/messages`,
      {
        method: "POST",
        body: FIRST,
        headers: { [IDEMPOTENCY_KEY_HEADER]: expect.any(String) },
      }
    )
    // Two writes, two keys.
    expect(keyOf(0)).not.toBe(keyOf(1))
    // The page it opens next is handed what it needs.
    expect(started).toEqual({ conversation: made(GPT), sent: SENT })
  })

  it("caches nothing for the page it opens, whose title the first message has just set, and has the list read again", async () => {
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    client.apiData.mockResolvedValueOnce(MADE).mockResolvedValueOnce(SENT)
    const { result } = renderHook(() => useStartConversation(WORKSPACE), {
      wrapper,
    })

    await act(async () => {
      await result.current.mutateAsync({ ...FIRST, model: OPUS })
    })

    // The row answered here has no title yet: held, it would stand in for
    // the titled one the conversation's page reads.
    expect(
      queryClient.getQueryData(chatKeys.conversation(CONVERSATION))
    ).toBeUndefined()
    expect(
      queryClient.getQueryData(chatKeys.messages(CONVERSATION))
    ).toBeUndefined()
    expect(invalidate).toHaveBeenCalledWith({ queryKey: chatKeys.lists() })
  })

  it("uses the conversation it made when a refused message is sent again, with the key it had", async () => {
    client.apiData
      .mockResolvedValueOnce(MADE)
      .mockRejectedValueOnce(limitRefusal())
      .mockResolvedValueOnce(SENT)
    const { result } = renderHook(() => useStartConversation(WORKSPACE), {
      wrapper,
    })

    await act(async () => {
      await result.current
        .mutateAsync({ ...FIRST, model: OPUS })
        .catch(() => undefined)
    })
    await waitFor(() => expect(result.current.error).toBeInstanceOf(ApiError))

    await act(async () => {
      await result.current.mutateAsync({ ...FIRST, model: OPUS })
    })

    // One conversation, however many tries.
    expect(client.apiData).toHaveBeenCalledTimes(3)
    expect(pathOf(2)).toBe(`/conversations/${CONVERSATION}/messages`)
    expect(keyOf(2)).toBe(keyOf(1))
  })

  it("moves that conversation to the model picked since, rather than making another", async () => {
    const moved = made(GPT)
    client.apiData
      .mockResolvedValueOnce(MADE)
      .mockRejectedValueOnce(
        new ApiError(409, "provider_unavailable", "No provider.", "req_2")
      )
      .mockResolvedValueOnce(moved)
      .mockResolvedValueOnce(SENT)
    const { result } = renderHook(() => useStartConversation(WORKSPACE), {
      wrapper,
    })

    await act(async () => {
      await result.current
        .mutateAsync({ ...FIRST, model: OPUS })
        .catch(() => undefined)
    })
    let started: unknown
    await act(async () => {
      started = await result.current.mutateAsync({ ...FIRST, model: GPT })
    })

    expect(client.apiData).toHaveBeenCalledTimes(4)
    expect(client.apiData).toHaveBeenNthCalledWith(
      3,
      `/conversations/${CONVERSATION}`,
      { method: "PATCH", body: { model: GPT } }
    )
    expect(pathOf(3)).toBe(`/conversations/${CONVERSATION}/messages`)
    expect(started).toEqual({ conversation: moved, sent: SENT })
  })

  it("sends an edited message under a new key", async () => {
    client.apiData
      .mockResolvedValueOnce(MADE)
      .mockRejectedValueOnce(limitRefusal())
      .mockResolvedValueOnce(SENT)
    const { result } = renderHook(() => useStartConversation(WORKSPACE), {
      wrapper,
    })

    await act(async () => {
      await result.current
        .mutateAsync({ ...FIRST, model: OPUS })
        .catch(() => undefined)
    })
    await act(async () => {
      await result.current.mutateAsync({ content: "Reworded", model: OPUS })
    })

    expect(keyOf(2)).not.toBe(keyOf(1))
  })

  it("makes a new conversation for the next start, under new keys", async () => {
    client.apiData
      .mockResolvedValueOnce(MADE)
      .mockResolvedValueOnce(SENT)
      .mockResolvedValueOnce(teammateConversationFixture)
      .mockResolvedValueOnce(SENT)
    const { result } = renderHook(() => useStartConversation(WORKSPACE), {
      wrapper,
    })

    for (let start = 0; start < 2; start++) {
      await act(async () => {
        await result.current.mutateAsync({ ...FIRST, model: OPUS })
      })
    }

    expect(pathOf(2)).toBe(`/workspaces/${WORKSPACE}/conversations`)
    expect(keyOf(2)).not.toBe(keyOf(0))
    expect(pathOf(3)).toBe(
      `/conversations/${teammateConversationFixture.id}/messages`
    )
    expect(keyOf(3)).not.toBe(keyOf(1))
  })
})

describe("useSendMessage", () => {
  const BODY = { content: "And which did we archive in May?" }
  const NEXT: SentMessage = {
    message: teammateMessageFixture,
    reply: { ...queuedReplyFixture, reply_to: teammateMessageFixture.id },
  }

  it("sends the message and puts it and its queued reply at the end of the transcript", async () => {
    queryClient.setQueryData(chatKeys.messages(CONVERSATION), [
      userMessageFixture,
      completedReplyFixture,
    ])
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    client.apiData.mockResolvedValueOnce(NEXT)
    const { result } = renderHook(() => useSendMessage(CONVERSATION), {
      wrapper,
    })

    await act(async () => {
      await result.current.mutateAsync(BODY)
    })

    expect(client.apiData).toHaveBeenCalledExactlyOnceWith(
      `/conversations/${CONVERSATION}/messages`,
      {
        method: "POST",
        body: BODY,
        headers: { [IDEMPOTENCY_KEY_HEADER]: expect.any(String) },
      }
    )
    expect(queryClient.getQueryData(chatKeys.messages(CONVERSATION))).toEqual([
      userMessageFixture,
      completedReplyFixture,
      NEXT.message,
      NEXT.reply,
    ])
    // A first message titles the conversation, and every one moves it up.
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: chatKeys.conversation(CONVERSATION),
    })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: chatKeys.lists() })
  })

  it("holds the answer once when the API answers the same message twice", async () => {
    queryClient.setQueryData(chatKeys.messages(CONVERSATION), [
      userMessageFixture,
      completedReplyFixture,
      NEXT.message,
      NEXT.reply,
    ])
    client.apiData.mockResolvedValueOnce(NEXT)
    const { result } = renderHook(() => useSendMessage(CONVERSATION), {
      wrapper,
    })

    await act(async () => {
      await result.current.mutateAsync(BODY)
    })

    expect(queryClient.getQueryData(chatKeys.messages(CONVERSATION))).toEqual([
      userMessageFixture,
      completedReplyFixture,
      NEXT.message,
      NEXT.reply,
    ])
  })

  it("sends the same message again under the key it had, and the next one under a new key", async () => {
    client.apiData
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(NEXT)
      .mockResolvedValueOnce(NEXT)
      .mockResolvedValueOnce(NEXT)
    const { result } = renderHook(() => useSendMessage(CONVERSATION), {
      wrapper,
    })

    await act(async () => {
      await result.current.mutateAsync(BODY).catch(() => undefined)
    })
    // Lost on the way: the transcript holds nothing it was not told.
    expect(
      queryClient.getQueryData(chatKeys.messages(CONVERSATION))
    ).toBeUndefined()
    await act(async () => {
      await result.current.mutateAsync(BODY)
    })
    expect(keyOf(1)).toBe(keyOf(0))

    // Sent: the same words again are a new message.
    await act(async () => {
      await result.current.mutateAsync(BODY)
    })
    expect(keyOf(2)).not.toBe(keyOf(1))

    await act(async () => {
      await result.current.mutateAsync({ content: "Something else" })
    })
    expect(keyOf(3)).not.toBe(keyOf(2))
  })
})

describe("useCancelReply", () => {
  it("stops the reply and holds it as the API answers it", async () => {
    const stopped: Message = {
      ...queuedReplyFixture,
      state: "cancelled",
      completed_at: "2026-09-21T08:05:02.000Z",
    }
    queryClient.setQueryData(chatKeys.messages(CONVERSATION), [
      userMessageFixture,
      queuedReplyFixture,
    ])
    client.apiData.mockResolvedValueOnce(stopped)
    const { result } = renderHook(() => useCancelReply(CONVERSATION), {
      wrapper,
    })

    await act(async () => {
      await result.current.mutateAsync(queuedReplyFixture.id)
    })

    expect(client.apiData).toHaveBeenCalledExactlyOnceWith(
      `/messages/${queuedReplyFixture.id}/cancel`,
      { method: "POST" }
    )
    expect(queryClient.getQueryData(chatKeys.messages(CONVERSATION))).toEqual([
      userMessageFixture,
      stopped,
    ])
  })

  it("leaves a reply still being written as it is, for its stream to settle", async () => {
    queryClient.setQueryData(chatKeys.messages(CONVERSATION), [
      userMessageFixture,
      streamingReplyFixture,
    ])
    client.apiData.mockResolvedValueOnce(streamingReplyFixture)
    const { result } = renderHook(() => useCancelReply(CONVERSATION), {
      wrapper,
    })

    await act(async () => {
      await result.current.mutateAsync(streamingReplyFixture.id)
    })

    expect(queryClient.getQueryData(chatKeys.messages(CONVERSATION))).toEqual([
      userMessageFixture,
      streamingReplyFixture,
    ])
  })
})

describe("useRetryReply", () => {
  it("asks for the reply again and puts the new one where the old one stood", async () => {
    queryClient.setQueryData(chatKeys.messages(CONVERSATION), [
      userMessageFixture,
      failedReplyFixture,
    ])
    client.apiData.mockResolvedValueOnce(queuedReplyFixture)
    const { result } = renderHook(() => useRetryReply(CONVERSATION), {
      wrapper,
    })

    await act(async () => {
      await result.current.mutateAsync(failedReplyFixture.id)
    })

    expect(client.apiData).toHaveBeenCalledExactlyOnceWith(
      `/messages/${failedReplyFixture.id}/retry`,
      {
        method: "POST",
        headers: { [IDEMPOTENCY_KEY_HEADER]: expect.any(String) },
      }
    )
    expect(queryClient.getQueryData(chatKeys.messages(CONVERSATION))).toEqual([
      userMessageFixture,
      queuedReplyFixture,
    ])
  })

  it("keeps the failed reply in place when the retry is refused, and asks again under the same key", async () => {
    queryClient.setQueryData(chatKeys.messages(CONVERSATION), [
      userMessageFixture,
      failedReplyFixture,
    ])
    client.apiData
      .mockRejectedValueOnce(limitRefusal())
      .mockResolvedValueOnce(queuedReplyFixture)
    const { result } = renderHook(() => useRetryReply(CONVERSATION), {
      wrapper,
    })

    await act(async () => {
      await result.current
        .mutateAsync(failedReplyFixture.id)
        .catch(() => undefined)
    })
    expect(queryClient.getQueryData(chatKeys.messages(CONVERSATION))).toEqual([
      userMessageFixture,
      failedReplyFixture,
    ])

    await act(async () => {
      await result.current.mutateAsync(failedReplyFixture.id)
    })
    expect(keyOf(1)).toBe(keyOf(0))
  })
})

describe("useUpdateConversation", () => {
  it("saves a new title and holds the row the API answers with", async () => {
    const renamed: Conversation = {
      ...conversationFixture,
      title: "Active projects",
    }
    queryClient.setQueryData(
      chatKeys.conversation(CONVERSATION),
      conversationFixture
    )
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    client.apiData.mockResolvedValueOnce(renamed)
    const { result } = renderHook(() => useUpdateConversation(CONVERSATION), {
      wrapper,
    })

    await act(async () => {
      await result.current.mutateAsync({ title: "Active projects" })
    })

    expect(client.apiData).toHaveBeenCalledExactlyOnceWith(
      `/conversations/${CONVERSATION}`,
      { method: "PATCH", body: { title: "Active projects" } }
    )
    expect(
      queryClient.getQueryData(chatKeys.conversation(CONVERSATION))
    ).toEqual(renamed)
    // The list shows the title too.
    expect(invalidate).toHaveBeenCalledWith({ queryKey: chatKeys.lists() })
  })

  it("moves the conversation to another model the same way", async () => {
    client.apiData.mockResolvedValueOnce({
      ...conversationFixture,
      model: "openai:gpt-6.2-sol",
    })
    const { result } = renderHook(() => useUpdateConversation(CONVERSATION), {
      wrapper,
    })

    await act(async () => {
      await result.current.mutateAsync({ model: "openai:gpt-6.2-sol" })
    })

    expect(client.apiData).toHaveBeenCalledExactlyOnceWith(
      `/conversations/${CONVERSATION}`,
      { method: "PATCH", body: { model: "openai:gpt-6.2-sol" } }
    )
  })

  it("keeps the row as it was when the change is refused", async () => {
    queryClient.setQueryData(
      chatKeys.conversation(CONVERSATION),
      conversationFixture
    )
    client.apiData.mockRejectedValueOnce(
      new ApiError(403, "forbidden", "Members only.", "req_3")
    )
    const { result } = renderHook(() => useUpdateConversation(CONVERSATION), {
      wrapper,
    })

    await act(async () => {
      await result.current
        .mutateAsync({ title: "Active projects" })
        .catch(() => undefined)
    })

    expect(
      queryClient.getQueryData(chatKeys.conversation(CONVERSATION))
    ).toEqual(conversationFixture)
  })
})

describe("useDeleteConversation", () => {
  it("deletes the conversation and drops its row from the list at once", async () => {
    queryClient.setQueryData(chatKeys.list(WORKSPACE), {
      pages: [page([conversationFixture, teammateConversationFixture])],
      pageParams: [null],
    })
    client.api.mockResolvedValueOnce(undefined)
    const { result } = renderHook(
      () => useDeleteConversation(conversationFixture),
      { wrapper }
    )

    await act(async () => {
      await result.current.mutateAsync()
    })

    expect(client.api).toHaveBeenCalledExactlyOnceWith(
      `/conversations/${CONVERSATION}`,
      { method: "DELETE" }
    )
    expect(queryClient.getQueryData(chatKeys.list(WORKSPACE))).toMatchObject({
      pages: [{ data: [teammateConversationFixture] }],
    })
  })

  it("keeps the row when the delete is refused: a reply is still being written", async () => {
    queryClient.setQueryData(chatKeys.list(WORKSPACE), {
      pages: [page([conversationFixture])],
      pageParams: [null],
    })
    client.api.mockRejectedValueOnce(
      new ApiError(409, "invalid_state_transition", "Stop it first.", "req_4")
    )
    const { result } = renderHook(
      () => useDeleteConversation(conversationFixture),
      { wrapper }
    )

    await act(async () => {
      await result.current.mutateAsync().catch(() => undefined)
    })

    expect(queryClient.getQueryData(chatKeys.list(WORKSPACE))).toMatchObject({
      pages: [{ data: [conversationFixture] }],
    })
    await waitFor(() => expect(result.current.error).toBeInstanceOf(ApiError))
  })
})
