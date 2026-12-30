import "server-only"

import type { __Pascal__ } from "@acme/shared/schemas"
import { cache } from "react"

import { apiData, isApiError } from "@/lib/api"
import { withSession } from "@/lib/session"

/**
 * `GET /__kebabs__/:__camel__Id`, by its id alone — the API finds its
 * Workspace (ADR-006) — once per request: the page and its metadata read the
 * same row. An id the API does not know, or one in a Workspace the caller is
 * not in, is `404`, and a malformed one `422`: both are a 404 in the shell.
 * `null` for those; anything else is the route's error.
 */
export const read__Pascal__ = cache(
  async (__camel__Id: string): Promise<__Pascal__ | null> => {
    try {
      return await withSession((init) =>
        apiData<__Pascal__>(
          `/__kebabs__/${encodeURIComponent(__camel__Id)}`,
          init
        )
      )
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
