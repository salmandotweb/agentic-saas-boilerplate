import type { AiGeneration } from "@acme/shared"
import { MAX_PAGE_SIZE } from "@acme/shared/constants"
import type { AiGenerationState } from "@acme/shared/constants/enums"
import { MODEL_CHOICES } from "@acme/shared/constants/models"
import type { CreateAiGeneration } from "@acme/shared/schemas"
import type { PlanLimitReached } from "@acme/shared/types/problem"
import type { Badge } from "@acme/ui/components/badge"
import type { InfiniteData } from "@tanstack/react-query"
import type { ComponentProps } from "react"

import {
  type FieldErrors,
  serverFieldErrors,
} from "@/features/auth/form-errors"
import { problemDetail } from "@/features/auth/problem"
import { type CursorPage, isApiError, planLimitOf } from "@/lib/api"
import { type ListState, listState } from "@/lib/list-state"

/**
 * The AI page's pure parts (scope 07): how a generation's state and model
 * read, when the list must read itself again, and where a refused request is
 * said. The views and the container share them; nothing here fetches.
 */

/** How often the newest generations are read again while one waits on the model. */
export const GENERATION_POLL_MS = 2_000

/** Generations per page: the server's first, and each older one. */
export const GENERATIONS_PAGE_SIZE = 20

/**
 * A generation's state as its badge says it: the state's own word, as the
 * docs' table of states names it (`concepts/ai-generation`).
 */
export const STATE_LABEL: Readonly<Record<AiGenerationState, string>> = {
  queued: "Queued",
  running: "Running",
  succeeded: "Succeeded",
  failed: "Failed",
}

type BadgeVariant = NonNullable<ComponentProps<typeof Badge>["variant"]>

/** The badge's tint per state: a note, never a fill (`Badge`'s status tints). */
export const STATE_BADGE: Readonly<Record<AiGenerationState, BadgeVariant>> = {
  queued: "mono",
  running: "info",
  succeeded: "success",
  failed: "destructive",
}

/** Still waiting on the model: queued, or its answer on the way. */
export function isPending(generation: Pick<AiGeneration, "state">): boolean {
  return generation.state === "queued" || generation.state === "running"
}

/**
 * How many of the newest generations one poll reads again: down to the
 * oldest pending one the list holds, at least a page's worth, never past the
 * API's page cap — or 0 when none is pending, and nothing is polled. One
 * request, however many older pages are loaded. A pending one deeper than
 * the cap, behind a hundred newer ones, waits for a reload rather than
 * keeping the page polling for it.
 */
export function pollReach(
  data: InfiniteData<CursorPage<AiGeneration>, unknown> | undefined
): number {
  const newest = (data?.pages.flatMap((page) => page.data) ?? []).slice(
    0,
    MAX_PAGE_SIZE
  )
  let oldestPending = -1
  newest.forEach((item, index) => {
    if (isPending(item)) oldestPending = index
  })
  return oldestPending < 0
    ? 0
    : Math.max(GENERATIONS_PAGE_SIZE, oldestPending + 1)
}

/**
 * The list with the newest generations read again folded in: each one it
 * holds takes its fresh copy, whichever page it is on, and ones it does not
 * hold yet — another Member's, asked for since — join the top. Nothing it
 * holds is dropped and no page's cursor moves, so "Show older generations"
 * carries on from where it was.
 */
export function mergeNewest<Param>(
  data: InfiniteData<CursorPage<AiGeneration>, Param> | undefined,
  newest: CursorPage<AiGeneration>
): InfiniteData<CursorPage<AiGeneration>, Param> | undefined {
  if (!data) return data
  const fresh = new Map(newest.data.map((item) => [item.id, item]))
  const held = new Set(
    data.pages.flatMap((page) => page.data.map((item) => item.id))
  )
  const joining = newest.data.filter((item) => !held.has(item.id))
  return {
    ...data,
    pages: data.pages.map((page, index) => ({
      ...page,
      data: [
        ...(index === 0 ? joining : []),
        ...page.data.map((item) => fresh.get(item.id) ?? item),
      ],
    })),
  }
}

/**
 * The list's state (`listState`) over every page the query holds: a failed
 * read with nothing to show is its failure, never its empty state.
 */
export function generationsState(query: {
  data: InfiniteData<CursorPage<AiGeneration>, unknown> | undefined
  isError: boolean
}): ListState {
  return listState({
    data: query.data?.pages.flatMap((page) => page.data),
    isError: query.isError,
  })
}

/**
 * The name `MODEL_CHOICES` gives a binding, or the binding itself for one no
 * longer offered: a generation outlives the model list it was made from.
 */
export function modelLabel(binding: string): string {
  return (
    MODEL_CHOICES.find((choice) => choice.binding === binding)?.label ?? binding
  )
}

/**
 * The list with `generation` first — a new one, or one an
 * `Idempotency-Key` answered again — held once, whichever page had it.
 */
export function withGeneration<Param>(
  data: InfiniteData<CursorPage<AiGeneration>, Param> | undefined,
  generation: AiGeneration
): InfiniteData<CursorPage<AiGeneration>, Param> | undefined {
  if (!data) return data
  const [first, ...rest] = data.pages.map((page) => ({
    ...page,
    data: page.data.filter((item) => item.id !== generation.id),
  }))
  if (!first) return data
  return {
    ...data,
    pages: [{ ...first, data: [generation, ...first.data] }, ...rest],
  }
}

/** The composer's fields, as the request body names them. */
export type ComposerField = keyof CreateAiGeneration

const FIELDS: readonly ComposerField[] = ["prompt", "model"]

/**
 * A model the API refused, in the reader's words rather than the schema's
 * list of what it takes: a tab from before the model list changed, or a
 * deploy half done.
 */
export const MODEL_REFUSED =
  "This model isn't available right now. Choose another model."

/**
 * Where the composer says why a request was refused, each in one place: the
 * month's allowance as `PlanLimitNotice` (scope 06), a model this deployment
 * cannot run as its own notice, a `422` under its field, anything else above
 * the button.
 */
export interface ComposerRefusal {
  planLimit: PlanLimitReached | null
  unavailable: boolean
  serverErrors: FieldErrors<ComposerField>
  failure: string | null
}

const NO_REFUSAL: ComposerRefusal = {
  planLimit: null,
  unavailable: false,
  serverErrors: {},
  failure: null,
}

export function composerRefusal(error: unknown): ComposerRefusal {
  if (!error) return NO_REFUSAL
  const limit = planLimitOf(error)
  if (limit) return { ...NO_REFUSAL, planLimit: limit }
  if (isApiError(error, "provider_unavailable")) {
    return { ...NO_REFUSAL, unavailable: true }
  }
  const serverErrors = serverFieldErrors(error, FIELDS)
  if (serverErrors.model) serverErrors.model = MODEL_REFUSED
  if (Object.keys(serverErrors).length > 0) {
    return { ...NO_REFUSAL, serverErrors }
  }
  return { ...NO_REFUSAL, failure: problemDetail(error) }
}
