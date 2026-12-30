import "server-only"

import type { Conversation } from "@acme/shared/schemas"
import { cache } from "react"

import { isApiError } from "@/lib/api"
import { withSession } from "@/lib/session"

import { readConversation } from "./read"

/**
 * A conversation's page reads it here, once per request: its metadata and
 * the page itself share the one row.
 */

/**
 * `GET /conversations/:conversationId`, by its id alone — the API finds its
 * Workspace (ADR-006). An id it does not know, or one in a Workspace the
 * caller is not in, is `404`, and a malformed one `422`: both are a 404 in
 * the shell (scope 08). `null` for those; anything else is the route's error.
 */
export const readConversationOrNull = cache(
  async (conversationId: string): Promise<Conversation | null> => {
    try {
      return await withSession((init) => readConversation(conversationId, init))
    } catch (error) {
      if (
        isApiError(error, "not_found") ||
        isApiError(error, "validation_failed")
      )
        return null
      throw error
    }
  }
)
