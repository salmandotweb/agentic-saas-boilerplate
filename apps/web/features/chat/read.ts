import { MAX_PAGE_SIZE } from "@acme/shared/constants"
import type { Conversation, Message } from "@acme/shared/schemas"

import { apiAll, apiData, apiPage, type CursorPage } from "@/lib/api"

import { CONVERSATIONS_PAGE_SIZE } from "./chat"

/**
 * The chat pages' reads (scope 11), plain functions so a page's server read
 * and the client's queries share them: the server passes the forwarded
 * session cookie in `init`, the browser sends its own.
 */

type ReadInit = { headers?: Record<string, string>; signal?: AbortSignal }

/**
 * `GET /workspaces/:workspaceId/conversations`: one page, the most recently
 * active first, after `cursor` — the previous page's `next_cursor` — or from
 * the top.
 */
export function readConversations(
  workspaceId: string,
  cursor: string | null = null,
  init: ReadInit = {}
): Promise<CursorPage<Conversation>> {
  return apiPage<Conversation>(`/workspaces/${workspaceId}/conversations`, {
    ...init,
    cursor,
    limit: CONVERSATIONS_PAGE_SIZE,
  })
}

/** `GET /conversations/:conversationId`, by its id alone (ADR-006). */
export function readConversation(
  conversationId: string,
  init: ReadInit = {}
): Promise<Conversation> {
  return apiData<Conversation>(
    `/conversations/${encodeURIComponent(conversationId)}`,
    init
  )
}

/**
 * `GET /conversations/:conversationId/messages`, every page, oldest first:
 * the transcript whole, replaced replies left out by the API.
 */
export async function readMessages(
  conversationId: string,
  init: ReadInit = {}
): Promise<Message[]> {
  const { data } = await apiAll<Message>(
    `/conversations/${encodeURIComponent(conversationId)}/messages`,
    { ...init, limit: MAX_PAGE_SIZE }
  )
  return data
}
