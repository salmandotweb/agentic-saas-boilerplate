import "server-only"

import type { Project } from "@acme/shared"
import { cache } from "react"

import { apiData, isApiError } from "@/lib/api"
import { withSession } from "@/lib/session"

/**
 * A Project's pages read it here, once per request: the overview and its
 * settings both render `ProjectHeader` from the same row.
 */

/**
 * `GET /projects/:projectId`, by its id alone — the API finds its Workspace
 * (ADR-006). An id it does not know, or one in a Workspace the caller is
 * not in, is `404`, and a malformed one `422`: both are a 404 in the shell
 * (scope 08). `null` for those; anything else is the route's error.
 */
export const readProject = cache(
  async (projectId: string): Promise<Project | null> => {
    try {
      return await withSession((init) =>
        apiData<Project>(`/projects/${encodeURIComponent(projectId)}`, init)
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
