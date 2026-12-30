import type { Invitation, Member } from "@acme/shared/schemas"

import { ADA_WORKSPACE_ID } from "@/features/auth/fixtures"

/**
 * FIXTURES — sample data only: the input of the Members view tests and of
 * the `/design-system` gallery. The Members page reads the API (architecture
 * 05 § Feature folders). Shaped exactly as `GET …/members` and
 * `GET …/invitations` send them, prefixed wire ids included.
 */

export const ADA_USER_ID = "usr_01j9xk3m4np6q7r8s9t0v1w2x3"

/** Ada founded the Workspace; she is its owner and alone in it. */
export const ownerFixture: Member = {
  workspace_id: ADA_WORKSPACE_ID,
  user_id: ADA_USER_ID,
  email: "ada@example.com",
  name: "Ada Okafor",
  avatar_url: null,
  role: "owner",
  created_at: "2026-09-21T08:00:00.000Z",
}

export const memberFixtures: readonly Member[] = [
  ownerFixture,
  {
    workspace_id: ADA_WORKSPACE_ID,
    user_id: "usr_01j9xk3m4np6q7r8s9t0v1w2x4",
    email: "sam@example.com",
    name: "Sam Reyes",
    avatar_url: null,
    role: "member",
    created_at: "2026-09-22T09:30:00.000Z",
  },
]

/** One invitation in each state the table meets. */
export const invitationFixtures: readonly Invitation[] = [
  {
    id: "inv_01j9xk3m4np6q7r8s9t0v1w2x3",
    workspace_id: ADA_WORKSPACE_ID,
    email: "lee@example.com",
    role: "member",
    state: "pending",
    invited_by: ADA_USER_ID,
    expires_at: "2026-09-29T08:00:00.000Z",
    accepted_at: null,
    revoked_at: null,
    created_at: "2026-09-22T08:00:00.000Z",
  },
  {
    id: "inv_01j9xk3m4np6q7r8s9t0v1w2x4",
    workspace_id: ADA_WORKSPACE_ID,
    email: "kim@example.com",
    role: "viewer",
    state: "expired",
    invited_by: ADA_USER_ID,
    expires_at: "2026-09-20T08:00:00.000Z",
    accepted_at: null,
    revoked_at: null,
    created_at: "2026-09-13T08:00:00.000Z",
  },
  {
    id: "inv_01j9xk3m4np6q7r8s9t0v1w2x5",
    workspace_id: ADA_WORKSPACE_ID,
    email: "sam@example.com",
    role: "member",
    state: "accepted",
    invited_by: ADA_USER_ID,
    expires_at: "2026-09-28T09:00:00.000Z",
    accepted_at: "2026-09-22T09:30:00.000Z",
    revoked_at: null,
    created_at: "2026-09-21T09:00:00.000Z",
  },
  {
    id: "inv_01j9xk3m4np6q7r8s9t0v1w2x6",
    workspace_id: ADA_WORKSPACE_ID,
    email: "old@example.com",
    role: "admin",
    state: "revoked",
    invited_by: ADA_USER_ID,
    expires_at: "2026-09-28T10:00:00.000Z",
    accepted_at: null,
    revoked_at: "2026-09-21T11:00:00.000Z",
    created_at: "2026-09-21T10:00:00.000Z",
  },
]

/** A pending invitation for `email`, for building a seat count. */
export function pendingInvitation(email: string, index: number): Invitation {
  return {
    ...invitationFixtures[0]!,
    id: `inv_01j9xk3m4np6q7r8s9t0v1w3${index}`,
    email,
  }
}
