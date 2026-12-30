import type { AiGeneration } from "@acme/shared"
import { MAX_PAGE_SIZE } from "@acme/shared/constants"
import { AI_GENERATION_STATE } from "@acme/shared/constants/enums"
import { MODEL_CHOICES } from "@acme/shared/constants/models"
import { describe, expect, it } from "vitest"

import { ApiError, type CursorPage } from "@/lib/api"

import {
  aiGenerationFixtures,
  failedGenerationFixture,
  generationLimitDetail,
  generationLimitFixture,
  queuedGenerationFixture,
  succeededGenerationFixture,
} from "./fixtures"
import {
  composerRefusal,
  GENERATIONS_PAGE_SIZE,
  generationsState,
  isPending,
  mergeNewest,
  MODEL_REFUSED,
  modelLabel,
  pollReach,
  STATE_BADGE,
  STATE_LABEL,
  withGeneration,
} from "./generations"

function page(
  data: readonly AiGeneration[],
  next: string | null = null
): CursorPage<AiGeneration> {
  return { data: [...data], next_cursor: next, has_more: next !== null }
}

describe("a generation's state", () => {
  it("has a label and a badge for every state the API sends", () => {
    for (const state of AI_GENERATION_STATE) {
      expect(STATE_LABEL[state], state).toBeTruthy()
      expect(STATE_BADGE[state], state).toBeTruthy()
    }
    // Never the brand: the badge is a note, not the screen's one highlight.
    expect(Object.values(STATE_BADGE)).not.toContain("highlight")
  })

  it("is pending while it is queued or running, and settled after", () => {
    const pending = AI_GENERATION_STATE.filter((state) => isPending({ state }))
    expect(pending).toEqual(
      AI_GENERATION_STATE.filter(
        (state) => state !== "succeeded" && state !== "failed"
      )
    )
  })
})

/** `count` settled generations, newest first, each an id of its own. */
function settled(count: number, from = 0): AiGeneration[] {
  return Array.from({ length: count }, (_, index) => ({
    ...succeededGenerationFixture,
    id: `gen_${String(from + index).padStart(26, "0")}`,
  }))
}

describe("pollReach", () => {
  const list = (...pages: AiGeneration[][]) => ({
    pages: pages.map((data, index) =>
      page(data, index < pages.length - 1 ? `cursor-${index}` : null)
    ),
    pageParams: pages.map((_, index) =>
      index === 0 ? null : `cursor-${index - 1}`
    ),
  })

  it("polls nothing while nothing is pending, however much is loaded", () => {
    expect(pollReach(undefined)).toBe(0)
    expect(pollReach(list(settled(20), settled(20, 20)))).toBe(0)
  })

  it("reads a page's worth from the top while a pending one is among the newest", () => {
    expect(
      pollReach(
        list([queuedGenerationFixture, ...settled(19)], settled(20, 20))
      )
    ).toBe(GENERATIONS_PAGE_SIZE)
  })

  it("reaches down to the oldest pending one, on whichever page, in one read", () => {
    // Ten pages loaded, the oldest pending one the 45th generation from the top.
    const pages = Array.from({ length: 10 }, (_, index) =>
      settled(20, index * 20)
    )
    pages[2]![4] = { ...pages[2]![4]!, state: "running" }
    expect(pollReach(list(...pages))).toBe(45)
  })

  it("leaves a pending one past the API's page cap to a reload", () => {
    const deep = settled(MAX_PAGE_SIZE + 5)
    deep[MAX_PAGE_SIZE + 2] = { ...deep[MAX_PAGE_SIZE + 2]!, state: "queued" }
    expect(pollReach(list(deep))).toBe(0)
  })
})

describe("mergeNewest", () => {
  it("gives each generation it holds its fresh copy, on whichever page, and drops nothing", () => {
    const top = settled(2)
    const older = [{ ...failedGenerationFixture, state: "running" as const }]
    const data = {
      pages: [page([queuedGenerationFixture, ...top], "cursor"), page(older)],
      pageParams: [null, "cursor"],
    }
    const done = { ...queuedGenerationFixture, state: "succeeded" as const }
    const failed = { ...older[0]!, state: "failed" as const }

    const merged = mergeNewest(data, page([done, ...top, failed], "next"))

    expect(merged?.pages.map((each) => each.data)).toEqual([
      [done, ...top],
      [failed],
    ])
    // No page's cursor moves, so older pages still load from where they were.
    expect(merged?.pages.map((each) => each.next_cursor)).toEqual([
      "cursor",
      null,
    ])
    expect(merged?.pageParams).toEqual(data.pageParams)
  })

  it("puts one it does not hold yet at the top", () => {
    const [joined, ...held] = settled(3)
    const data = { pages: [page(held)], pageParams: [null] }

    const merged = mergeNewest(data, page([joined!, ...held]))

    expect(merged?.pages[0]?.data.map((item) => item.id)).toEqual(
      [joined!, ...held].map((item) => item.id)
    )
    expect(mergeNewest(undefined, page(held))).toBeUndefined()
  })
})

describe("generationsState", () => {
  it("reads every page, and never calls a failed read with nothing to show empty", () => {
    const pages = (...data: AiGeneration[][]) => ({
      pages: data.map((each) => page(each)),
      pageParams: data.map(() => null),
    })

    expect(generationsState({ data: pages([]), isError: false })).toBe("empty")
    expect(generationsState({ data: pages([]), isError: true })).toBe("failed")
    expect(
      generationsState({
        data: pages([], [succeededGenerationFixture]),
        isError: true,
      })
    ).toBe("ready")
    expect(generationsState({ data: undefined, isError: false })).toBe(
      "loading"
    )
  })
})

describe("modelLabel", () => {
  it("names every offered model, and falls back to the binding for one no longer offered", () => {
    for (const choice of MODEL_CHOICES) {
      expect(modelLabel(choice.binding)).toBe(choice.label)
    }
    expect(modelLabel("anthropic:claude-3-opus")).toBe(
      "anthropic:claude-3-opus"
    )
    expect(modelLabel("openai:gpt-4.1")).toBe("openai:gpt-4.1")
  })
})

describe("withGeneration", () => {
  it("puts a new generation first, and holds a replayed one once", () => {
    const [queued, running, ...older] = aiGenerationFixtures
    const data = {
      pages: [page([running!], "cursor"), page(older)],
      pageParams: [null, "cursor"],
    }

    const added = withGeneration(data, queued!)
    expect(added?.pages[0]?.data.map((item) => item.id)).toEqual([
      queued!.id,
      running!.id,
    ])
    expect(added?.pages[1]).toEqual(data.pages[1])

    // An `Idempotency-Key` answered again: the same generation, not a second.
    const replayed = withGeneration(added, { ...older[0]!, state: "failed" })
    expect(
      replayed?.pages.flatMap((each) => each.data.map((item) => item.id))
    ).toEqual([older[0]!.id, queued!.id, running!.id, older[1]!.id])
    expect(withGeneration(undefined, queued!)).toBeUndefined()
  })
})

describe("composerRefusal", () => {
  const refusal = (
    code: ConstructorParameters<typeof ApiError>[1],
    status: number,
    extras: Partial<{
      errors: ConstructorParameters<typeof ApiError>[4]
      extensions: Record<string, unknown>
    }> = {}
  ) =>
    new ApiError(
      status,
      code,
      "The API's sentence.",
      "req_1",
      extras.errors ?? [],
      null,
      extras.extensions ?? {}
    )

  it("says nothing before anything was refused", () => {
    expect(composerRefusal(null)).toEqual({
      planLimit: null,
      unavailable: false,
      serverErrors: {},
      failure: null,
    })
  })

  it("shows the month's allowance as the plan limit, with the API's sentence", () => {
    const error = new ApiError(
      403,
      "plan_limit_reached",
      generationLimitDetail,
      "req_1",
      [],
      null,
      { ...generationLimitFixture }
    )
    expect(composerRefusal(error)).toMatchObject({
      planLimit: generationLimitFixture,
      failure: null,
    })
  })

  it("puts a refused model under its picker, in the reader's words rather than the schema's", () => {
    expect(
      composerRefusal(
        refusal("validation_failed", 422, {
          errors: [
            {
              path: "model",
              message:
                'Invalid option: expected one of "anthropic:claude-opus-5-6"|"openai:gpt-6.2-sol"',
            },
          ],
        })
      )
    ).toEqual({
      planLimit: null,
      unavailable: false,
      serverErrors: { model: MODEL_REFUSED },
      failure: null,
    })
  })

  it("says a model this deployment cannot run in its own notice", () => {
    expect(composerRefusal(refusal("provider_unavailable", 409))).toMatchObject(
      { unavailable: true, failure: null }
    )
  })

  it("puts a refused prompt under its field, and anything else above the button", () => {
    expect(
      composerRefusal(
        refusal("validation_failed", 422, {
          errors: [{ path: "prompt", message: "Write a prompt." }],
        })
      )
    ).toMatchObject({
      serverErrors: { prompt: "Write a prompt." },
      failure: null,
    })
    expect(composerRefusal(refusal("conflict", 409))).toMatchObject({
      failure: "The API's sentence.",
    })
    // A 422 that names neither field is said above the button too.
    expect(
      composerRefusal(
        refusal("validation_failed", 422, {
          errors: [{ path: "stream", message: "Unrecognized key." }],
        })
      )
    ).toMatchObject({ serverErrors: {}, failure: "The API's sentence." })
    expect(composerRefusal(new TypeError("fetch failed")).failure).toBe(
      "We could not reach Acme. Check your connection and try again."
    )
  })
})
