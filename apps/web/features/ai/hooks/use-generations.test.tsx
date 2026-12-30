import type { AiGeneration } from "@acme/shared"
import {
  QueryClient,
  QueryClientProvider,
  useInfiniteQuery,
} from "@tanstack/react-query"
import { act, renderHook } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { CursorPage } from "@/lib/api"

import { succeededGenerationFixture } from "../fixtures"
import { GENERATION_POLL_MS, GENERATIONS_PAGE_SIZE } from "../generations"
import {
  aiKeys,
  generationsOptions,
  useGenerationPoll,
} from "./use-generations"

/**
 * Following a pending generation (scope 07) costs one request a tick,
 * however many older pages the list has loaded: the newest are read again
 * from the top, down to the oldest pending one, and folded into the list —
 * never the infinite list's every page, one request each, which would spend
 * a session's rate limit in seconds. The API is stubbed at `lib/api.ts`.
 */

const client = vi.hoisted(() => ({ apiPage: vi.fn(), apiData: vi.fn() }))

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  apiPage: client.apiPage,
  apiData: client.apiData,
}))

const WORKSPACE = "ws_01j9xk3m4np6q7r8s9t0v1w2x3"
const PATH = `/workspaces/${WORKSPACE}/ai-generations`

function generation(
  index: number,
  state: AiGeneration["state"] = "succeeded"
): AiGeneration {
  return {
    ...succeededGenerationFixture,
    id: `gen_${String(index).padStart(26, "0")}`,
    state,
  }
}

function page(
  data: AiGeneration[],
  next: string | null
): CursorPage<AiGeneration> {
  return { data, next_cursor: next, has_more: next !== null }
}

/** `count` pages of twenty, newest first, each after the last's cursor. */
function loaded(count: number, next: string | null = null) {
  return {
    pages: Array.from({ length: count }, (_, index) =>
      page(
        Array.from({ length: 20 }, (_, row) => generation(index * 20 + row)),
        index < count - 1 ? `cursor-${index}` : next
      )
    ),
    pageParams: [
      null,
      ...Array.from({ length: count - 1 }, (_, index) => `cursor-${index}`),
    ],
  }
}

/** The newest `count` of `data`, as one read from the top answers them. */
function newest(data: ReturnType<typeof loaded>, count: number) {
  return page(
    data.pages.flatMap((each) => each.data).slice(0, count),
    "cursor-top"
  )
}

let queryClient: QueryClient

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
}

/** The list and its poll, as the AI page mounts them. */
function useAiList() {
  const list = useInfiniteQuery(generationsOptions(WORKSPACE, page([], null)))
  useGenerationPoll(WORKSPACE, list.data)
  return list
}

async function tick(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  queryClient = new QueryClient({
    // What the page already holds stays put: only the poll reads.
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  client.apiPage.mockReset()
})

afterEach(() => {
  queryClient.clear()
  vi.useRealTimers()
})

describe("useGenerationPoll", () => {
  it("reads only the newest again, once a tick, with ten pages loaded, and folds them in", async () => {
    const data = loaded(10)
    data.pages[0]!.data[0] = generation(0, "queued")
    queryClient.setQueryData(aiKeys.list(WORKSPACE), data)
    const answer = newest(data, GENERATIONS_PAGE_SIZE)
    answer.data[0] = generation(0, "running")
    client.apiPage.mockResolvedValue(answer)

    const { result } = renderHook(useAiList, { wrapper })
    await tick()
    await tick(GENERATION_POLL_MS * 3)

    // Switched on, then three ticks: four reads, not forty.
    expect(client.apiPage).toHaveBeenCalledTimes(4)
    for (const [path, init] of client.apiPage.mock.calls) {
      expect(path).toBe(PATH)
      expect(init).toMatchObject({ cursor: null, limit: GENERATIONS_PAGE_SIZE })
    }
    expect(result.current.data?.pages).toHaveLength(10)
    expect(result.current.data?.pages[0]?.data[0]?.state).toBe("running")
  })

  it("reaches a pending one on an older page in that same one read", async () => {
    const data = loaded(10)
    data.pages[2]!.data[4] = generation(44, "running")
    queryClient.setQueryData(aiKeys.list(WORKSPACE), data)
    const answer = newest(data, 45)
    answer.data[44] = generation(44, "succeeded")
    client.apiPage.mockResolvedValue(answer)

    const { result } = renderHook(useAiList, { wrapper })
    await tick()

    expect(client.apiPage).toHaveBeenCalledTimes(1)
    expect(client.apiPage).toHaveBeenCalledWith(
      PATH,
      expect.objectContaining({ cursor: null, limit: 45 })
    )
    expect(result.current.data?.pages[2]?.data[4]?.state).toBe("succeeded")
  })

  it("stops once every generation has settled, and never polls a settled list", async () => {
    const data = loaded(3)
    data.pages[0]!.data[0] = generation(0, "queued")
    queryClient.setQueryData(aiKeys.list(WORKSPACE), data)
    const answer = newest(data, GENERATIONS_PAGE_SIZE)
    answer.data[0] = generation(0, "succeeded")
    client.apiPage.mockResolvedValue(answer)

    const { result } = renderHook(useAiList, { wrapper })
    await tick()
    await tick(GENERATION_POLL_MS * 5)

    expect(client.apiPage).toHaveBeenCalledTimes(1)
    expect(result.current.data?.pages[0]?.data[0]?.state).toBe("succeeded")
  })

  it("leaves older generations loading from where they were", async () => {
    const data = loaded(2, "cursor-older")
    data.pages[0]!.data[0] = generation(0, "queued")
    queryClient.setQueryData(aiKeys.list(WORKSPACE), data)
    const answer = newest(data, GENERATIONS_PAGE_SIZE)
    answer.data[0] = generation(0, "succeeded")
    client.apiPage.mockResolvedValue(answer)

    const { result } = renderHook(useAiList, { wrapper })
    await tick()
    client.apiPage.mockResolvedValue(page([generation(40)], null))
    await act(async () => {
      await result.current.fetchNextPage()
    })
    await tick()

    expect(client.apiPage).toHaveBeenLastCalledWith(
      PATH,
      expect.objectContaining({ cursor: "cursor-older", limit: 20 })
    )
    expect(result.current.data?.pages).toHaveLength(3)
  })
})
