import type { __Pascal__ } from "@acme/shared/schemas"

import { ADA_WORKSPACE_ID, sessionFixture } from "@/features/auth/fixtures"

/**
 * FIXTURES — __humans__ exactly as `GET /workspaces/:workspaceId/__kebabs__`
 * sends them, prefixed wire ids included: the input of the view tests and of
 * the `/design-system` gallery. The pages read the API.
 */
const ADA_USER = sessionFixture.user.id

export const __camel__Fixtures: readonly __Pascal__[] = [
  {
    id: "__prefix___01j9xk3m4np6q7r8s9t0v1w2x3",
    workspace_id: ADA_WORKSPACE_ID,
    name: "First __human__",
    created_by: ADA_USER,
    created_at: "2026-09-21T08:00:00.000Z",
    updated_at: "2026-09-21T08:00:00.000Z",
  },
  {
    id: "__prefix___01j9xk3m4np6q7r8s9t0v1w2x4",
    workspace_id: ADA_WORKSPACE_ID,
    name: "Second __human__",
    created_by: ADA_USER,
    created_at: "2026-09-22T09:00:00.000Z",
    updated_at: "2026-09-23T10:30:00.000Z",
  },
]
