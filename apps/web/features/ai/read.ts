import type { AiGeneration } from "@acme/shared"

import { apiPage, type CursorPage } from "@/lib/api"

import { GENERATIONS_PAGE_SIZE } from "./generations"

/**
 * The AI page's one read (scope 07), a plain function so the page's server
 * read and the client's older pages and polling share it: the server passes
 * the forwarded session cookie in `init`, the browser sends its own.
 */

type ReadInit = { headers?: Record<string, string>; signal?: AbortSignal }

/**
 * `GET /workspaces/:workspaceId/ai-generations`: one page, newest first,
 * after `cursor` — the previous page's `next_cursor` — or from the newest;
 * `limit` generations, a page's worth unless a poll asks for more.
 */
export function readGenerations(
  workspaceId: string,
  cursor: string | null = null,
  init: ReadInit = {},
  limit: number = GENERATIONS_PAGE_SIZE
): Promise<CursorPage<AiGeneration>> {
  return apiPage<AiGeneration>(`/workspaces/${workspaceId}/ai-generations`, {
    ...init,
    cursor,
    limit,
  })
}
