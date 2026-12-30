import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  api,
  apiAll,
  ApiError,
  apiStream,
  apiUrl,
  newIdempotencyKey,
  planLimitOf,
  problemFrom,
  type SseFrame,
  sseParser,
} from "./api"

/**
 * The one door to the API (architecture 05 § Data): what a problem document
 * becomes, and how a whole list is read. `fetch` is stubbed; the parsing is
 * the unit under test.
 */

function problem(body: unknown, status = 403): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/problem+json" },
  })
}

const planLimitBody = {
  type: "urn:acme:problem:plan_limit_reached",
  title: "Plan limit reached",
  status: 403,
  detail:
    "The Free plan includes 3 active projects, and this workspace has 3. Upgrade to Pro for more.",
  code: "plan_limit_reached",
  request_id: "req_01",
  limit: { key: "projects", value: 3 },
  current: 3,
  upgrade_path: "pro",
}

describe("apiUrl", () => {
  it("repeats a parameter once per value, and drops empty ones", () => {
    const url = new URL(
      apiUrl("/workspaces/ws_1/audit-events", {
        event: ["member.invited", "member.removed"],
        limit: 25,
        actor: undefined,
        from: "",
        to: null,
      })
    )
    expect(url.searchParams.getAll("event")).toEqual([
      "member.invited",
      "member.removed",
    ])
    expect(url.searchParams.get("limit")).toBe("25")
    expect([...url.searchParams.keys()]).toEqual(["event", "event", "limit"])
  })
})

describe("problemFrom", () => {
  it("keeps a problem's extension members, and only those", async () => {
    const error = await problemFrom(problem(planLimitBody))

    expect(error.code).toBe("plan_limit_reached")
    expect(error.message).toBe(planLimitBody.detail)
    expect(error.requestId).toBe("req_01")
    expect(error.extensions).toEqual({
      limit: { key: "projects", value: 3 },
      current: 3,
      upgrade_path: "pro",
    })
  })

  it("carries no extension members for a body that has none, or none at all", async () => {
    const conflict = await problemFrom(
      problem(
        {
          type: "urn:acme:problem:conflict",
          title: "Conflict",
          status: 409,
          detail: "No.",
          code: "conflict",
          request_id: "req_02",
        },
        409
      )
    )
    const gateway = await problemFrom(
      new Response("<html>Bad gateway</html>", {
        status: 502,
        statusText: "Bad Gateway",
      })
    )

    expect(conflict.extensions).toEqual({})
    expect(gateway.code).toBe("unknown")
    expect(gateway.extensions).toEqual({})
  })
})

describe("planLimitOf", () => {
  it("reads the limit, the count and the plan that lifts it from a 403 plan_limit_reached", async () => {
    const error = await problemFrom(problem(planLimitBody))

    expect(planLimitOf(error)).toEqual({
      limit: { key: "projects", value: 3 },
      current: 3,
      upgrade_path: "pro",
    })
  })

  it("is null for another error, and for a body missing the members", async () => {
    expect(planLimitOf(new ApiError(409, "conflict", "No."))).toBeNull()
    expect(planLimitOf(new TypeError("Failed to fetch"))).toBeNull()
    expect(
      planLimitOf(
        new ApiError(403, "plan_limit_reached", "Limit.", null, [], null, {
          limit: { key: "projects" },
        })
      )
    ).toBeNull()
  })
})

describe("apiAll", () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function page(data: number[], next: string | null) {
    return new Response(
      JSON.stringify({ data, next_cursor: next, has_more: next !== null }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    )
  }

  it("follows next_cursor until the last page, passing each cursor back", async () => {
    fetchMock
      .mockResolvedValueOnce(page([1, 2], "c1"))
      .mockResolvedValueOnce(page([3], null))

    const result = await apiAll<number>("/workspaces/ws_1/members", {
      limit: 2,
    })

    expect(result).toEqual({ data: [1, 2, 3], complete: true })
    const urls = fetchMock.mock.calls.map(([url]) => String(url))
    expect(urls[0]).toContain("/workspaces/ws_1/members?limit=2")
    expect(urls[0]).not.toContain("cursor=")
    expect(urls[1]).toContain("cursor=c1")
  })
})

describe("a request's signal", () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  /** Calls the API with `caller`, and returns the signal `fetch` was given. */
  function sentSignal(caller: AbortController): AbortSignal {
    fetchMock.mockReturnValue(new Promise(() => undefined))
    void api("/auth/me", { signal: caller.signal }).catch(() => undefined)
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined
    return init?.signal as AbortSignal
  }

  it("aborts when the caller does", () => {
    const caller = new AbortController()
    const sent = sentSignal(caller)
    expect(sent.aborted).toBe(false)
    caller.abort()
    expect(sent.aborted).toBe(true)
  })

  it("aborts when the caller does in a browser with no AbortSignal.any (Safari before 17.4)", () => {
    const any = Object.getOwnPropertyDescriptor(AbortSignal, "any")
    Reflect.deleteProperty(AbortSignal, "any")
    try {
      const caller = new AbortController()
      const sent = sentSignal(caller)
      expect(sent.aborted).toBe(false)
      caller.abort()
      expect(sent.aborted).toBe(true)
    } finally {
      if (any) Object.defineProperty(AbortSignal, "any", any)
    }
  })
})

describe("sseParser", () => {
  /** Every event `chunks` complete, fed one piece at a time. */
  function parse(...chunks: string[]): SseFrame[] {
    const parser = sseParser()
    return chunks.flatMap((chunk) => parser.push(chunk))
  }

  it("reads an event's name, its id and its data as JSON", () => {
    expect(parse('id: 7\nevent: text\ndata: {"delta":"Hi"}\n\n')).toEqual([
      { id: 7, event: "text", data: { delta: "Hi" } },
    ])
  })

  it("reads an event cut anywhere between two reads", () => {
    const whole =
      'id: 1\nevent: text\ndata: {"delta":"Hel"}\n\nid: 2\nevent: text\ndata: {"delta":"lo"}\n\n'
    const expected = [
      { id: 1, event: "text", data: { delta: "Hel" } },
      { id: 2, event: "text", data: { delta: "lo" } },
    ]

    for (let cut = 1; cut < whole.length; cut += 1) {
      expect(
        parse(whole.slice(0, cut), whole.slice(cut)),
        `cut ${cut}`
      ).toEqual(expected)
    }
    expect(parse(...whole)).toEqual(expected)
  })

  it("joins the data lines of one event with a newline", () => {
    expect(parse("event: note\ndata: one\ndata: two\n\n")).toEqual([
      { event: "note", data: "one\ntwo" },
    ])
    expect(parse('data: {"a":\ndata: 1}\n\n')).toEqual([
      { event: "message", data: { a: 1 } },
    ])
  })

  it("says nothing for a comment, and nothing for an event with no data", () => {
    expect(parse(": keep-alive\n\n", ":\n\n", "event: ping\n\n")).toEqual([])
    expect(
      parse(
        ': keep-alive\n\nid: 3\nevent: text\n: mid-event\ndata: {"delta":"a"}\n\n'
      )
    ).toEqual([{ id: 3, event: "text", data: { delta: "a" } }])
  })

  it("gives an id only to the event that carried it", () => {
    expect(
      parse(
        'id: 4\nevent: reset\ndata: {}\n\nevent: done\ndata: {"message":null}\n\n'
      )
    ).toEqual([
      { id: 4, event: "reset", data: {} },
      { event: "done", data: { message: null } },
    ])
  })

  it("takes CRLF and CR line endings, a CRLF cut in half included", () => {
    const expected = [{ id: 9, event: "text", data: { delta: "x" } }]
    expect(
      parse('id: 9\r\nevent: text\r\ndata: {"delta":"x"}\r\n\r\n')
    ).toEqual(expected)
    expect(parse('id: 9\revent: text\rdata: {"delta":"x"}\r\r', "")).toEqual([])
    expect(parse('id: 9\revent: text\rdata: {"delta":"x"}\r\r', ":\n")).toEqual(
      expected
    )
    expect(
      parse("id: 9\r", '\nevent: text\r\ndata: {"delta":"x"}\r', "\n\r", "\n")
    ).toEqual(expected)
  })

  it("keeps a value with no space after the colon, and an event not yet ended", () => {
    expect(parse('event:text\ndata:{"delta":"y"}\n\n')).toEqual([
      { event: "text", data: { delta: "y" } },
    ])
    expect(parse('event: text\ndata: {"delta":"z"}\n')).toEqual([])
  })
})

describe("apiStream", () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  /** A `text/event-stream` response that writes each chunk in a read of its own. */
  function eventStream(chunks: (string | Uint8Array)[]): Response {
    const encoder = new TextEncoder()
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) {
            controller.enqueue(
              typeof chunk === "string" ? encoder.encode(chunk) : chunk
            )
          }
          controller.close()
        },
      }),
      { status: 200, headers: { "Content-Type": "text/event-stream" } }
    )
  }

  async function collect(
    path: string,
    init?: Parameters<typeof apiStream>[1]
  ): Promise<SseFrame[]> {
    const frames: SseFrame[] = []
    for await (const frame of apiStream(path, init)) frames.push(frame)
    return frames
  }

  it("yields each event of the response, across reads, until it ends", async () => {
    fetchMock.mockResolvedValue(
      eventStream([
        ': keep-alive\n\nid: 1\nevent: text\ndata: {"del',
        'ta":"Hel"}\n\nid: 2\nevent: text\n',
        'data: {"delta":"lo"}\n\nevent: done\ndata: {"message":{"id":"msg_1"}}\n\n',
      ])
    )

    expect(await collect("/messages/msg_1/stream")).toEqual([
      { id: 1, event: "text", data: { delta: "Hel" } },
      { id: 2, event: "text", data: { delta: "lo" } },
      { event: "done", data: { message: { id: "msg_1" } } },
    ])
  })

  it("keeps a character whose bytes two reads split", async () => {
    const bytes = new TextEncoder().encode(
      'id: 1\nevent: text\ndata: {"delta":"café ✓"}\n\n'
    )
    const cut = bytes.indexOf(0xc3) + 1
    fetchMock.mockResolvedValue(
      eventStream([bytes.slice(0, cut), bytes.slice(cut)])
    )

    expect(await collect("/messages/msg_1/stream")).toEqual([
      { id: 1, event: "text", data: { delta: "café ✓" } },
    ])
  })

  it("asks for an event stream with the session, the position and the caller's signal", async () => {
    fetchMock.mockResolvedValue(eventStream([]))
    const caller = new AbortController()

    await collect("/messages/msg_1/stream", {
      query: { after: 12 },
      signal: caller.signal,
    })

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toMatch(/\/api\/v1\/messages\/msg_1\/stream\?after=12$/)
    expect(init.credentials).toBe("include")
    expect(init.cache).toBe("no-store")
    expect((init.headers as Record<string, string>).Accept).toBe(
      "text/event-stream"
    )
    expect(init.signal?.aborted).toBe(false)
    caller.abort()
    expect(init.signal?.aborted).toBe(true)
  })

  it("says the response has started before its first event, and not for a refusal", async () => {
    const seen: string[] = []
    fetchMock.mockResolvedValueOnce(
      eventStream(['id: 1\nevent: text\ndata: {"delta":"a"}\n\n'])
    )
    for await (const frame of apiStream("/messages/msg_1/stream", {
      onOpen: () => seen.push("open"),
    })) {
      seen.push(frame.event)
    }
    expect(seen).toEqual(["open", "text"])

    const onOpen = vi.fn()
    fetchMock.mockResolvedValueOnce(problem({ code: "not_found" }, 404))
    await collect("/messages/msg_9/stream", { onOpen }).catch(() => undefined)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it("throws the API's problem for a response that is not 2xx", async () => {
    fetchMock.mockResolvedValue(
      problem(
        {
          type: "urn:acme:problem:not_found",
          title: "Not found",
          status: 404,
          detail: "There is no message with this id.",
          code: "not_found",
          request_id: "req_02",
        },
        404
      )
    )

    const failure = await collect("/messages/msg_9/stream").catch(
      (error: unknown) => error
    )

    expect(failure).toBeInstanceOf(ApiError)
    expect(failure).toMatchObject({
      status: 404,
      code: "not_found",
      requestId: "req_02",
    })
  })

  it("rejects when the connection drops part-way, after the events it had", async () => {
    const encoder = new TextEncoder()
    let pulls = 0
    fetchMock.mockResolvedValue(
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            pulls += 1
            if (pulls === 1) {
              controller.enqueue(
                encoder.encode('id: 1\nevent: text\ndata: {"delta":"a"}\n\n')
              )
            } else controller.error(new TypeError("network error"))
          },
        }),
        { status: 200 }
      )
    )

    const frames: SseFrame[] = []
    const failure = await (async () => {
      for await (const frame of apiStream("/messages/msg_1/stream")) {
        frames.push(frame)
      }
    })().catch((error: unknown) => error)

    expect(frames).toEqual([{ id: 1, event: "text", data: { delta: "a" } }])
    expect(failure).toBeInstanceOf(TypeError)
  })

  it("cancels the response when the reader stops early", async () => {
    const cancelled = vi.fn()
    fetchMock.mockResolvedValue(
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              new TextEncoder().encode(
                'id: 1\nevent: text\ndata: {"delta":"a"}\n\n'
              )
            )
          },
          cancel: cancelled,
        }),
        { status: 200 }
      )
    )

    for await (const frame of apiStream("/messages/msg_1/stream")) {
      expect(frame.id).toBe(1)
      break
    }

    expect(cancelled).toHaveBeenCalledTimes(1)
  })
})

describe("newIdempotencyKey", () => {
  it("is 128 random bits as 32 hex characters, new each time", () => {
    const keys = Array.from({ length: 50 }, () => newIdempotencyKey())
    for (const key of keys) expect(key).toMatch(/^[0-9a-f]{32}$/)
    expect(new Set(keys).size).toBe(keys.length)
  })
})
