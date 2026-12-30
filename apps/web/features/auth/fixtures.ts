import type {
  InvitationPreview,
  SessionEnvelope,
  UserPreferences,
} from "@acme/shared"

/**
 * FIXTURES — sample data only: the input of the auth and shell view tests and
 * of the `/design-system` gallery. Nothing the app renders for a signed-in
 * Member comes from here (architecture 05 § Feature folders).
 *
 * Shaped exactly as the API sends them — `GET /auth/me` and
 * `GET /invitations/:token` — prefixed wire ids included.
 */

const preferences: UserPreferences = {
  theme: "system",
  timezone: null,
  sidebar_collapsed: false,
  last_workspace_id: null,
  onboarding_dismissed_at: null,
}

/** What a plan allows, as the envelope carries it; read, never recomputed. */
const freeLimits: SessionEnvelope["workspaces"][number]["limits"] = {
  seats: 3,
  projects: 3,
  generationsPerMonth: 50,
  chatMessagesPerMonth: 100,
}

const proLimits: SessionEnvelope["workspaces"][number]["limits"] = {
  seats: null,
  projects: null,
  generationsPerMonth: 2_000,
  chatMessagesPerMonth: 5_000,
}

export const ADA_WORKSPACE_ID = "ws_01j9xk3m4np6q7r8s9t0v1w2x3"
export const ACME_WORKSPACE_ID = "ws_01j9xk3m4np6q7r8s9t0v1w2x4"

/** Ada, just signed up and not verified yet: her own Workspace, and a Member of Acme. */
export const sessionFixture: SessionEnvelope = {
  user: {
    id: "usr_01j9xk3m4np6q7r8s9t0v1w2x3",
    email: "ada@example.com",
    name: "Ada Okafor",
    avatar_url: null,
    email_verified_at: null,
    created_at: "2026-09-21T08:00:00.000Z",
  },
  preferences,
  workspaces: [
    {
      id: ADA_WORKSPACE_ID,
      name: "Ada's workspace",
      slug: "ada",
      role: "owner",
      plan: "free",
      limits: freeLimits,
      features: [],
    },
    {
      id: ACME_WORKSPACE_ID,
      name: "Acme",
      slug: "acme",
      role: "member",
      plan: "pro",
      limits: proLimits,
      features: ["audit_log", "service_tokens"],
    },
  ],
}

/** The same account once the emailed link has been used. */
export const verifiedSessionFixture: SessionEnvelope = {
  ...sessionFixture,
  user: {
    ...sessionFixture.user,
    email_verified_at: "2026-09-21T08:05:00.000Z",
  },
}

/** An invitation to Acme, as `GET /invitations/:token` describes it. */
export const invitationPreviewFixture: InvitationPreview = {
  workspace_name: "Acme",
  workspace_slug: "acme",
  invited_by_name: "Marco Diaz",
  masked_email: "a•••@example.com",
  role: "member",
  state: "pending",
  expires_at: "2026-09-28T08:00:00.000Z",
}
