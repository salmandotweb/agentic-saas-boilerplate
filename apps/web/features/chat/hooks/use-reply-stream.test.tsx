import type { Message } from "@acme/shared/schemas"
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query"
import { act, renderHook } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError, type SseFrame } from "@/lib/api"

import { replyInFlight } from "../chat"
import {
  completedReplyFixture,
  finishedToolCallFixture,
  runningToolCallFixture,
  streamingReplyFixture,
  userMessageFixture,
} from "../fixtures"
import { chatKeys } from "../keys"
import { messagesOptions } from "./use-chat"
import {
  openingStream,
  readStreamEvent,
  type ReplyStreamAction,
  type ReplyStreamState,
  replyStreamReducer,
  STREAM_RETRY_DELAYS_MS,
  useReplyStream,
} from "./use-reply-stream"

/**
 * Following a reply (scope 11, ADR-014): the stream's events build the
 * reply's parts with the reducer the worker stores them with; a response
 * that ends without `done` is opened again from the last event's `id`, so
 * nothing is lost or shown twice; `reset` clears what was shown; and `done`
 * puts the finished message in the cache in place of what was accumulated.
 * The API is stubbed at `lib/api.ts`.
 */

const client = vi.hoisted(() => ({ apiStream: vi.fn() }))

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  apiStream: client.apiStream,
}))

const REPLY = streamingReplyFixture
const [FIRST_WAIT = 0, SECOND_WAIT = 0] = STREAM_RETRY_DELAYS_MS
const PATH = `/messages/${REPLY.id}/stream`
const CONVERSATION = REPLY.conversation_id

/** The reply, finished: what `done` carries, and what the cache then holds. */
const SETTLED: Message = {
  ...completedReplyFixture,
  id: REPLY.id,
}

const text = (id: number, delta: string): SseFrame => ({
  id,
  event: "text",
  data: { delta },
})
const done = (message: Message = SETTLED): SseFrame => ({
  event: "done",
  data: { message },
})

type StreamInit = { signal?: AbortSignal; onOpen?: () => void }

/**
 * One response of the stream: it opens a moment after it was asked for,
 * delivers `frames`, then ends as `end` says — cleanly (the server's cap),
 * with the connection dropped, or never, staying open until the reader
 * hangs up.
 */
function response(
  frames: readonly SseFrame[],
  end: "ends" | "drops" | "stays open" = "ends"
) {
  return async function* (_path: string, init: StreamInit = {}) {
    await Promise.resolve()
    init.onOpen?.()
    yield* frames
    if (end === "drops") throw new TypeError("Failed to fetch")
    if (end === "stays open") {
      await new Promise<void>((resolve) => {
        init.signal?.addEventListener("abort", () => resolve(), { once: true })
      })
    }
  }
}

/** A response the API refused before it started. */
function refusal(error: ApiError) {
  return (): AsyncIterable<SseFrame> => ({
    [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(error) }),
  })
}

let queryClient: QueryClient

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
}

/** The transcript and its stream, as a conversation's page mounts them. */
function useFollowed() {
  const messages = useQuery(
    messagesOptions(CONVERSATION, [userMessageFixture, REPLY])
  )
  return {
    messages: messages.data,
    ...useReplyStream(replyInFlight(messages.data)),
  }
}

async function tick(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

/** The `after` each request asked for, in order. */
function asked(): (number | undefined)[] {
  return client.apiStream.mock.calls.map(
    ([, init]) => (init as { query: { after?: number } }).query.after
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  client.apiStream.mockReset()
})

afterEach(() => {
  queryClient.clear()
  vi.useRealTimers()
})

describe("replyStreamReducer", () => {
  const RUN = "msg_1#0"
  const opened = replyStreamReducer(openingStream(RUN), {
    type: "opened",
    run: RUN,
  })
  const event = (
    state: ReplyStreamState,
    action: Extract<ReplyStreamAction, { type: "event" }>
  ) => replyStreamReducer(state, action)

  it("starts connecting with nothing shown, and is live once the response opens", () => {
    expect(openingStream(RUN)).toEqual({
      run: RUN,
      parts: [],
      status: "connecting",
    })
    expect(opened.status).toBe("live")
  })

  it("builds the parts as the worker stores them: text joined, a tool call opened and closed", () => {
    let state = opened
    for (const delta of ["Let me ", "check."]) {
      state = event(state, {
        type: "event",
        run: RUN,
        event: { event: "text", data: { delta } },
      })
    }
    state = event(state, {
      type: "event",
      run: RUN,
      event: {
        event: "tool_call",
        data: {
          id: runningToolCallFixture.id,
          name: runningToolCallFixture.name,
          title: runningToolCallFixture.title,
          input: runningToolCallFixture.input,
        },
      },
    })
    expect(state.parts).toEqual([
      { type: "text", text: "Let me check." },
      runningToolCallFixture,
    ])

    state = event(state, {
      type: "event",
      run: RUN,
      event: {
        event: "tool_result",
        data: {
          id: finishedToolCallFixture.id,
          state: "succeeded",
          summary: "Found 3 projects",
        },
      },
    })
    expect(state.parts).toEqual([
      { type: "text", text: "Let me check." },
      finishedToolCallFixture,
    ])
  })

  it("clears what it has shown on reset, and stays live", () => {
    const written = event(opened, {
      type: "event",
      run: RUN,
      event: { event: "text", data: { delta: "Half an answer" } },
    })
    const reset = event(written, {
      type: "event",
      run: RUN,
      event: { event: "reset" },
    })
    expect(reset).toEqual({ run: RUN, parts: [], status: "live" })
  })

  it("keeps what it has shown while it reconnects, and after it gives up", () => {
    const written = event(opened, {
      type: "event",
      run: RUN,
      event: { event: "text", data: { delta: "Half an answer" } },
    })
    const dropped = replyStreamReducer(written, { type: "dropped", run: RUN })
    expect(dropped).toEqual({ ...written, status: "reconnecting" })
    expect(replyStreamReducer(dropped, { type: "failed", run: RUN })).toEqual({
      ...written,
      status: "failed",
    })
    // The next event says the stream is back.
    expect(
      event(dropped, {
        type: "event",
        run: RUN,
        event: { event: "text", data: { delta: "." } },
      }).status
    ).toBe("live")
  })

  it("starts another run from its beginning, never from what the last one showed", () => {
    const written = event(opened, {
      type: "event",
      run: RUN,
      event: { event: "text", data: { delta: "The old reply" } },
    })
    expect(
      replyStreamReducer(written, { type: "opened", run: "msg_2#0" })
    ).toEqual({ run: "msg_2#0", parts: [], status: "live" })
  })
})

describe("readStreamEvent", () => {
  it("reads each event the API sends", () => {
    expect(readStreamEvent(text(1, "Hi"))).toEqual({
      event: "text",
      data: { delta: "Hi" },
    })
    expect(readStreamEvent({ id: 2, event: "reset", data: {} })).toEqual({
      event: "reset",
    })
    expect(readStreamEvent(done())).toEqual({
      event: "done",
      message: SETTLED,
    })
  })

  it("drops a member this build does not know, rather than the event", () => {
    expect(
      readStreamEvent({
        id: 3,
        event: "tool_result",
        data: {
          id: "call_1",
          state: "succeeded",
          summary: "Found 3 projects",
          duration_ms: 12,
        },
      })
    ).toEqual({
      event: "tool_result",
      data: { id: "call_1", state: "succeeded", summary: "Found 3 projects" },
    })
  })

  it("says nothing for an event it does not know or cannot read", () => {
    expect(readStreamEvent({ id: 4, event: "usage", data: {} })).toBeNull()
    expect(readStreamEvent({ id: 5, event: "message", data: "hi" })).toBeNull()
    expect(readStreamEvent({ id: 6, event: "text", data: {} })).toBeNull()
    expect(readStreamEvent({ id: 7, event: "text", data: "{" })).toBeNull()
    expect(readStreamEvent({ event: "done", data: {} })).toBeNull()
    expect(
      readStreamEvent({ event: "done", data: { message: "msg_1" } })
    ).toBeNull()
  })
})

describe("useReplyStream", () => {
  it("opens nothing while no reply is in flight", async () => {
    const { result } = renderHook(() => useReplyStream(null), { wrapper })
    await tick()

    expect(result.current.stream).toBeNull()
    expect(client.apiStream).not.toHaveBeenCalled()
  })

  it("shows the reply as its events arrive, from the start of the stream", async () => {
    client.apiStream.mockImplementationOnce(
      response(
        [text(1, "Three projects "), text(2, "are active")],
        "stays open"
      )
    )
    const { result } = renderHook(() => useFollowed(), { wrapper })
    expect(result.current.stream).toEqual({
      replyId: REPLY.id,
      parts: [],
      status: "connecting",
    })

    await tick()

    expect(client.apiStream).toHaveBeenCalledTimes(1)
    expect(client.apiStream).toHaveBeenCalledWith(
      PATH,
      expect.objectContaining({ query: { after: undefined } })
    )
    expect(result.current.stream).toEqual({
      replyId: REPLY.id,
      parts: [{ type: "text", text: "Three projects are active" }],
      status: "live",
    })
    // The stored message is untouched until `done`.
    expect(result.current.messages).toEqual([userMessageFixture, REPLY])
  })

  it("puts the finished message in the cache on done, in place of what it accumulated", async () => {
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    client.apiStream.mockImplementationOnce(
      response([text(1, "A draft the worker then rewrote"), done()])
    )
    const { result } = renderHook(() => useFollowed(), { wrapper })
    await tick()

    // `done` is authoritative: the message's own parts, not the stream's.
    expect(result.current.messages).toEqual([userMessageFixture, SETTLED])
    expect(queryClient.getQueryData(chatKeys.messages(CONVERSATION))).toEqual([
      userMessageFixture,
      SETTLED,
    ])
    // Nothing is in flight any more, so the stream is closed for good.
    expect(result.current.stream).toBeNull()
    await tick(60_000)
    expect(client.apiStream).toHaveBeenCalledTimes(1)
    // The conversation moved up its list.
    expect(invalidate).toHaveBeenCalledWith({ queryKey: chatKeys.lists() })
  })

  it("answers a settled reply at once: done alone", async () => {
    client.apiStream.mockImplementationOnce(response([done()]))
    const { result } = renderHook(() => useFollowed(), { wrapper })
    await tick()

    expect(result.current.messages).toEqual([userMessageFixture, SETTLED])
    expect(result.current.stream).toBeNull()
  })

  it("picks a response that ended without done up again, after the last event it has", async () => {
    client.apiStream
      .mockImplementationOnce(
        response([text(1, "Three "), text(2, "projects")])
      )
      .mockImplementationOnce(
        // The server replays nothing it was told the reader has; one that
        // did is not shown twice.
        response([text(2, "projects"), text(3, " are active"), done()])
      )
    const { result } = renderHook(() => useFollowed(), { wrapper })
    await tick()

    expect(result.current.stream).toEqual({
      replyId: REPLY.id,
      parts: [{ type: "text", text: "Three projects" }],
      status: "reconnecting",
    })
    expect(client.apiStream).toHaveBeenCalledTimes(1)

    await tick(FIRST_WAIT)

    expect(asked()).toEqual([undefined, 2])
    expect(result.current.messages).toEqual([userMessageFixture, SETTLED])
    expect(result.current.stream).toBeNull()
  })

  it("picks a dropped connection up the same way, keeping what it had shown", async () => {
    client.apiStream
      .mockImplementationOnce(response([text(1, "Three ")], "drops"))
      .mockImplementationOnce(response([text(2, "projects")], "stays open"))
    const { result } = renderHook(() => useFollowed(), { wrapper })
    await tick()
    expect(result.current.stream?.status).toBe("reconnecting")

    await tick(FIRST_WAIT)

    expect(asked()).toEqual([undefined, 1])
    expect(result.current.stream).toEqual({
      replyId: REPLY.id,
      parts: [{ type: "text", text: "Three projects" }],
      status: "live",
    })
  })

  it("clears what it has shown on reset, and carries on from the reset's own id", async () => {
    client.apiStream
      .mockImplementationOnce(
        response(
          [
            text(1, "A first try"),
            { id: 2, event: "reset", data: {} },
            text(3, "A second try"),
          ],
          "drops"
        )
      )
      .mockImplementationOnce(response([], "stays open"))
    const { result } = renderHook(() => useFollowed(), { wrapper })
    await tick()

    expect(result.current.stream?.parts).toEqual([
      { type: "text", text: "A second try" },
    ])

    await tick(FIRST_WAIT)
    expect(asked()).toEqual([undefined, 3])
  })

  it("waits longer before each try that brings nothing, then gives up and says so", async () => {
    client.apiStream.mockImplementation(response([], "drops"))
    const { result } = renderHook(() => useFollowed(), { wrapper })
    await tick()
    expect(client.apiStream).toHaveBeenCalledTimes(1)

    for (const [index, delay] of STREAM_RETRY_DELAYS_MS.entries()) {
      expect(result.current.stream?.status).toBe("reconnecting")
      // Not a moment before its wait is over.
      await tick(delay - 1)
      expect(client.apiStream).toHaveBeenCalledTimes(index + 1)
      await tick(1)
      expect(client.apiStream).toHaveBeenCalledTimes(index + 2)
    }

    expect(result.current.stream?.status).toBe("failed")
    await tick(60_000)
    expect(client.apiStream).toHaveBeenCalledTimes(
      STREAM_RETRY_DELAYS_MS.length + 1
    )
  })

  it("starts the waits over whenever a try brings something new", async () => {
    // More drops than the ladder has steps, each after one new event.
    const drops = STREAM_RETRY_DELAYS_MS.length + 2
    for (let seq = 1; seq <= drops; seq++) {
      client.apiStream.mockImplementationOnce(
        response([text(seq, `${seq} `)], "drops")
      )
    }
    client.apiStream.mockImplementationOnce(response([], "stays open"))
    const { result } = renderHook(() => useFollowed(), { wrapper })
    await tick()

    for (let seq = 1; seq <= drops; seq++) {
      expect(result.current.stream?.status).toBe("reconnecting")
      await tick(FIRST_WAIT)
    }

    expect(result.current.stream?.status).toBe("live")
    expect(asked()).toEqual([
      undefined,
      ...Array.from({ length: drops }, (_, index) => index + 1),
    ])
  })

  it("gives up at once on a refusal asking again will not change", async () => {
    client.apiStream.mockImplementation(
      refusal(new ApiError(404, "not_found", "Not found.", "req_404"))
    )
    const { result } = renderHook(() => useFollowed(), { wrapper })
    await tick()

    expect(result.current.stream?.status).toBe("failed")
    await tick(60_000)
    expect(client.apiStream).toHaveBeenCalledTimes(1)
  })

  it("tries again after a refusal that passes: the API busy, or too many requests", async () => {
    client.apiStream
      .mockImplementationOnce(
        refusal(new ApiError(503, "upstream_unavailable", "Down.", "req_503"))
      )
      .mockImplementationOnce(
        refusal(new ApiError(429, "rate_limited", "Slow down.", "req_429"))
      )
      .mockImplementationOnce(response([text(1, "Back")], "stays open"))
    const { result } = renderHook(() => useFollowed(), { wrapper })
    await tick()

    await tick(FIRST_WAIT)
    expect(result.current.stream?.status).toBe("reconnecting")
    await tick(SECOND_WAIT)

    expect(result.current.stream).toMatchObject({
      parts: [{ type: "text", text: "Back" }],
      status: "live",
    })
  })

  it("opens a stream that gave up again from its start, when asked to", async () => {
    client.apiStream.mockImplementation(
      refusal(new ApiError(404, "not_found", "Not found.", "req_404"))
    )
    const { result } = renderHook(() => useFollowed(), { wrapper })
    await tick()
    expect(result.current.stream?.status).toBe("failed")

    client.apiStream.mockImplementation(
      response([text(1, "Three projects")], "stays open")
    )
    act(() => result.current.reconnect())
    // Straight back to connecting: nothing of the last attempt is shown.
    expect(result.current.stream).toEqual({
      replyId: REPLY.id,
      parts: [],
      status: "connecting",
    })
    await tick()

    expect(asked()).toEqual([undefined, undefined])
    expect(result.current.stream).toEqual({
      replyId: REPLY.id,
      parts: [{ type: "text", text: "Three projects" }],
      status: "live",
    })
  })

  it("opens a stream that gave up again once the browser is back online", async () => {
    client.apiStream.mockImplementation(
      refusal(new ApiError(404, "not_found", "Not found.", "req_404"))
    )
    const { result } = renderHook(() => useFollowed(), { wrapper })
    await tick()
    expect(result.current.stream?.status).toBe("failed")

    client.apiStream.mockImplementation(response([done()]))
    act(() => {
      window.dispatchEvent(new Event("online"))
    })
    await tick()

    expect(client.apiStream).toHaveBeenCalledTimes(2)
    expect(result.current.messages).toEqual([userMessageFixture, SETTLED])
  })

  it("ignores events it does not know, and carries on", async () => {
    client.apiStream.mockImplementationOnce(
      response(
        [
          text(1, "Three "),
          { id: 2, event: "usage", data: { input_tokens: 12 } },
          { id: 3, event: "text", data: "not an object" },
          text(4, "projects"),
        ],
        "stays open"
      )
    )
    const { result } = renderHook(() => useFollowed(), { wrapper })
    await tick()

    expect(result.current.stream).toEqual({
      replyId: REPLY.id,
      parts: [{ type: "text", text: "Three projects" }],
      status: "live",
    })
  })

  it("hangs up when the page leaves, and says nothing afterwards", async () => {
    let signal: AbortSignal | undefined
    client.apiStream.mockImplementation((path: string, init: StreamInit) => {
      signal = init.signal
      return response([text(1, "Three ")], "stays open")(path, init)
    })
    const { unmount } = renderHook(() => useFollowed(), { wrapper })
    await tick()
    expect(signal?.aborted).toBe(false)

    unmount()
    expect(signal?.aborted).toBe(true)
    await tick(60_000)
    expect(client.apiStream).toHaveBeenCalledTimes(1)
  })

  it("follows the next reply from its own start once another is in flight", async () => {
    const NEXT: Message = { ...REPLY, id: "msg_01j9xk3m4np6q7r8s9t0v1w2xz" }
    client.apiStream
      .mockImplementationOnce(
        response([text(1, "The first reply")], "stays open")
      )
      .mockImplementationOnce(response([text(1, "The retry")], "stays open"))
    const { result, rerender } = renderHook(
      ({ reply }: { reply: Message }) => useReplyStream(reply),
      { wrapper, initialProps: { reply: REPLY } }
    )
    await tick()
    expect(result.current.stream?.parts).toEqual([
      { type: "text", text: "The first reply" },
    ])

    rerender({ reply: NEXT })
    // Nothing of the reply it replaced is shown, even for a moment.
    expect(result.current.stream).toEqual({
      replyId: NEXT.id,
      parts: [],
      status: "connecting",
    })
    await tick()

    expect(client.apiStream).toHaveBeenLastCalledWith(
      `/messages/${NEXT.id}/stream`,
      expect.objectContaining({ query: { after: undefined } })
    )
    expect(result.current.stream?.parts).toEqual([
      { type: "text", text: "The retry" },
    ])
  })
})
