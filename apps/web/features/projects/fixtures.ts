import type { Project } from "@acme/shared"

import { ADA_WORKSPACE_ID, sessionFixture } from "@/features/auth/fixtures"

/**
 * FIXTURES — Projects exactly as `GET /workspaces/:workspaceId/projects`
 * sends them, prefixed wire ids included: the input of the Projects view
 * tests and of the `/design-system` gallery's list, settings and danger zone.
 * The Projects pages read the API.
 */
const ADA_USER = sessionFixture.user.id

export const projectRecordFixtures: readonly Project[] = [
  {
    id: "proj_01j9xk3m4np6q7r8s9t0v1w2x3",
    workspace_id: ADA_WORKSPACE_ID,
    name: "First project",
    slug: "first-project",
    description: null,
    state: "active",
    created_by: ADA_USER,
    archived_at: null,
    created_at: "2026-09-21T08:00:00.000Z",
    updated_at: "2026-09-21T08:00:00.000Z",
  },
  {
    id: "proj_01j9xk3m4np6q7r8s9t0v1w2x4",
    workspace_id: ADA_WORKSPACE_ID,
    name: "Checkout v2",
    slug: "checkout-v2",
    description: "Fewer abandoned checkouts for returning customers.",
    state: "active",
    created_by: ADA_USER,
    archived_at: null,
    created_at: "2026-09-22T09:00:00.000Z",
    updated_at: "2026-09-22T09:00:00.000Z",
  },
  {
    id: "proj_01j9xk3m4np6q7r8s9t0v1w2x5",
    workspace_id: ADA_WORKSPACE_ID,
    name: "Legacy billing",
    slug: "legacy-billing",
    description: "Retired once invoicing moved to the new provider.",
    state: "archived",
    created_by: ADA_USER,
    archived_at: "2026-09-22T12:00:00.000Z",
    created_at: "2026-09-14T09:00:00.000Z",
    updated_at: "2026-09-22T12:00:00.000Z",
  },
]
