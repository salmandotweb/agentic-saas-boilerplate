"use client"

import {
  CHAT_STREAM_EVENT,
  type ChatStreamEvent,
} from "@acme/shared/constants/enums"
import {
  applyChatPartEvent,
  type ChatPartEvent,
  chatStreamDataSchemas,
  type Message,
  type MessagePart,
} from "@acme/shared/schemas"
import { type QueryClient, useQueryClient } from "@tanstack/react-query"
import { useCallback, useEffect, useReducer, useState } from "react"
import type { z } from "zod"

import { apiStream, isApiError, type SseFrame } from "@/lib/api"

import { withMessage } from "../chat"
import { chatKeys } from "../keys"

/**
 * Following a reply while it is written (scope 11, ADR-014): the page reads
 * `GET /messages/:messageId/stream`, builds the reply's parts from its events
 * with the one reducer the worker stores them with (`applyChatPartEvent`),
 * and puts the finished message in the query cache when `done` arrives. A
 * response that ends without `done` — a dropped connection, the server's
 * ten-minute cap — is opened again from the last event's `id`, so nothing is
 * lost and nothing is shown twice.
 */

/**
 * How long to wait before each try at picking a stream up again. A try that
 * brings nothing new counts; one that brings an event starts the ladder
 * over. Past the last step the stream gives up and says so.
 */
export const STREAM_RETRY_DELAYS_MS: readonly number[] = [
  500, 1_000, 2_000, 4_000,
]

/**
 * Where a stream stands: opening its first response, reading it, waiting to
 * open it again after a drop, or given up.
 */
export type ReplyStreamStatus =
  "connecting" | "live" | "reconnecting" | "failed"

export type ReplyStreamState = {
  /** The run this is: a reply's id, and which attempt at following it. */
  run: string
  /** What the stream has shown of the reply so far. */
  parts: readonly MessagePart[]
  status: ReplyStreamStatus
}

/** The reply started over: clear what this stream has shown. */
type ResetEvent = { event: "reset" }

/** One event of a stream that says something, as the hook reads it. */
export type ReplyStreamEvent =
  ChatPartEvent | ResetEvent | { event: "done"; message: Message }

export type ReplyStreamAction =
  | { type: "opened"; run: string }
  | { type: "event"; run: string; event: ChatPartEvent | ResetEvent }
  | { type: "dropped"; run: string }
  | { type: "failed"; run: string }

/** A run before its first response. */
export function openingStream(run: string): ReplyStreamState {
  return { run, parts: [], status: "connecting" }
}

/**
 * The stream's state after one thing happened to it. An action of another
 * run starts from that run's beginning: a reply that was tried again, or a
 * stream reconnected by hand, never inherits what the last one showed.
 */
export function replyStreamReducer(
  state: ReplyStreamState,
  action: ReplyStreamAction
): ReplyStreamState {
  const current = state.run === action.run ? state : openingStream(action.run)
  switch (action.type) {
    case "opened":
      return { ...current, status: "live" }
    case "event":
      return {
        ...current,
        status: "live",
        parts:
          action.event.event === "reset"
            ? []
            : applyChatPartEvent(current.parts, action.event),
      }
    case "dropped":
      return { ...current, status: "reconnecting" }
    case "failed":
      return { ...current, status: "failed" }
  }
}

const EVENTS: readonly string[] = CHAT_STREAM_EVENT

/**
 * The API's schema of each part event, less its strictness: a member this
 * build does not know is dropped rather than refused, so a tab older than
 * the API keeps reading.
 */
const PART_SCHEMAS: Readonly<Record<ChatPartEvent["event"], z.ZodType>> = {
  text: chatStreamDataSchemas.text.strip(),
  tool_call: chatStreamDataSchemas.tool_call.strip(),
  tool_result: chatStreamDataSchemas.tool_result.strip(),
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * One server-sent event as a stream event, or null for one that says
 * nothing this page knows: an unknown name, or data that is not the event's
 * shape. A part event is read with the API's own schema (`PART_SCHEMAS`);
 * `done`'s message is taken as any other response is.
 */
export function readStreamEvent(frame: SseFrame): ReplyStreamEvent | null {
  if (!EVENTS.includes(frame.event)) return null
  const name = frame.event as ChatStreamEvent
  if (name === "reset") return { event: "reset" }
  if (name === "done") {
    const message = isObject(frame.data) ? frame.data.message : null
    return isObject(message) && typeof message.id === "string"
      ? { event: "done", message: message as Message }
      : null
  }
  const parsed = PART_SCHEMAS[name].safeParse(frame.data)
  return parsed.success
    ? ({ event: name, data: parsed.data } as ChatPartEvent)
    : null
}

/** Resolves after `ms`, or at once when `signal` aborts. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener("abort", finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    signal.addEventListener("abort", finish, { once: true })
  })
}

/** A refusal asking again will not change: the id unknown, the session over. */
function isFinal(error: unknown): boolean {
  return isApiError(error) && error.status < 500 && error.status !== 429
}

/**
 * Reads one reply's stream until `done`, opening it again after each drop
 * from the last event it has (`?after=<seq>`), and tells `dispatch` what
 * happened. Ends without a word once `signal` aborts.
 */
async function followReply({
  replyId,
  run,
  signal,
  dispatch,
  onDone,
}: {
  replyId: string
  run: string
  signal: AbortSignal
  dispatch: (action: ReplyStreamAction) => void
  onDone: (message: Message) => void
}): Promise<void> {
  let lastSeq = 0
  let fruitless = 0
  for (;;) {
    let final = false
    try {
      const frames = apiStream(
        `/messages/${encodeURIComponent(replyId)}/stream`,
        {
          query: { after: lastSeq > 0 ? lastSeq : undefined },
          signal,
          onOpen: () => {
            if (!signal.aborted) dispatch({ type: "opened", run })
          },
        }
      )
      for await (const frame of frames) {
        if (signal.aborted) return
        const event = readStreamEvent(frame)
        if (!event) continue
        if (event.event === "done") {
          onDone(event.message)
          return
        }
        if (frame.id !== undefined) {
          // Already shown: a reconnect never repeats an event.
          if (frame.id <= lastSeq) continue
          lastSeq = frame.id
        }
        fruitless = 0
        dispatch({ type: "event", run, event })
      }
    } catch (error) {
      if (signal.aborted) return
      final = isFinal(error)
    }
    if (signal.aborted) return

    fruitless += 1
    const delay = STREAM_RETRY_DELAYS_MS[fruitless - 1]
    if (final || delay === undefined) {
      dispatch({ type: "failed", run })
      return
    }
    dispatch({ type: "dropped", run })
    await pause(delay, signal)
    if (signal.aborted) return
  }
}

/** The finished reply, in the transcript's cache; the list's order moved. */
function settle(queryClient: QueryClient, message: Message): void {
  queryClient.setQueryData<Message[]>(
    chatKeys.messages(message.conversation_id),
    (messages) => withMessage(messages, message)
  )
  void queryClient.invalidateQueries({ queryKey: chatKeys.lists() })
}

/** What an open stream has to show: whose reply, its parts, and its state. */
export type ReplyStream = {
  replyId: string
  parts: readonly MessagePart[]
  status: ReplyStreamStatus
}

const IDLE: ReplyStreamState = openingStream("")

/**
 * The stream of `reply` — the conversation's reply in flight, or null when
 * none is — for as long as it is being written. `stream` is what it has
 * shown so far; the finished message replaces it in the messages cache when
 * `done` arrives, and the stream closes. `reconnect` opens a stream that
 * gave up again, from the start.
 */
export function useReplyStream(reply: Pick<Message, "id"> | null): {
  stream: ReplyStream | null
  reconnect: () => void
} {
  const queryClient = useQueryClient()
  const replyId = reply?.id ?? null
  const [attempt, setAttempt] = useState(0)
  const run = `${replyId ?? ""}#${attempt}`
  const [state, dispatch] = useReducer(replyStreamReducer, IDLE)

  useEffect(() => {
    if (replyId === null) return
    const controller = new AbortController()
    void followReply({
      replyId,
      run,
      signal: controller.signal,
      dispatch,
      onDone: (message) => settle(queryClient, message),
    })
    return () => controller.abort()
  }, [replyId, run, queryClient])

  const reconnect = useCallback(() => setAttempt((current) => current + 1), [])

  const { parts, status } = state.run === run ? state : openingStream(run)
  const gaveUp = replyId !== null && status === "failed"

  // A stream that gave up while the browser was offline picks itself up
  // once it is back, without waiting to be asked.
  useEffect(() => {
    if (!gaveUp) return
    window.addEventListener("online", reconnect)
    return () => window.removeEventListener("online", reconnect)
  }, [gaveUp, reconnect])

  return {
    stream: replyId === null ? null : { replyId, parts, status },
    reconnect,
  }
}
