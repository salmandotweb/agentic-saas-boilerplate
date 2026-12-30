import type { AuditEventEntry } from "@acme/shared"
import type { PlanLimitReached } from "@acme/shared/types/problem"

import {
  type PaletteCommand,
  paletteCommands,
} from "@/components/palette-commands"
import type { WorkspaceOption } from "@/components/workspace-switcher"
import type { SessionsActions } from "@/features/account/components/sessions-list"
import { ADA_WORKSPACE_ID, sessionFixture } from "@/features/auth/fixtures"
import type { MembersActions } from "@/features/members/components/members-view"
import {
  ADA_USER_ID,
  memberFixtures,
  ownerFixture,
} from "@/features/members/fixtures"
import { projectRecordFixtures } from "@/features/projects/fixtures"
import {
  transferCandidates,
  type WorkspaceTransfer,
} from "@/features/settings/components/workspace-danger-zone"
import { ApiError } from "@/lib/api"
import type { Failure } from "@/lib/failure"

/**
 * What the gallery feeds the product's views besides the feature fixtures:
 * callbacks that do nothing, the refusals the API sends, and the shell's
 * narrow view types built from those fixtures. Nothing here reaches the API.
 */

export function noop(): void {}

/** A write that lands. */
export function landed(): Promise<void> {
  return Promise.resolve()
}

/** A write the API refused; the view's own `failure` says why. */
export function refused(): Promise<never> {
  return Promise.reject(new Error("refused"))
}

/** The digest `instrumentation.ts` logs, as a route's boundary quotes it. */
export const routeFailure = Object.assign(new Error("fetch failed"), {
  digest: "3052491187",
})

/**
 * A `403 forbidden` the browser caught, as `AccessGuard` words it: the
 * sentence names the role, and the request id is the reference.
 */
export const roleRefused = new ApiError(
  403,
  "forbidden",
  "Only admins and the owner can do this. You're a viewer.",
  "req_01K5W3J9Q7ZC2X8B4N6M0PTRVA"
)

/** A panel's read that failed, as `readPanel` hands it over. */
export const panelFailure: Failure = {
  reference: "req_01K5W3J9Q7ZC2X8B4N6M0PTRVB",
  refusal: null,
}

/** `403 plan_limit_reached` on Free, as `planLimitOf` reads it. */
export const seatLimit: PlanLimitReached = {
  limit: { key: "seats", value: 3 },
  current: 3,
  upgrade_path: "pro",
}

export const projectLimit: PlanLimitReached = {
  limit: { key: "projects", value: 3 },
  current: 3,
  upgrade_path: "pro",
}

/** The Members page's writes, every one a no-op, with overrides. */
export function membersActions(
  overrides: Partial<MembersActions> = {}
): MembersActions {
  return {
    busyId: null,
    errors: {},
    planLimits: {},
    resent: new Set(),
    onInvite: noop,
    onChangeRole: noop,
    onRemove: landed,
    removing: false,
    removeFailure: null,
    onRemoveClosed: noop,
    onResend: noop,
    onRevoke: landed,
    revoking: false,
    revokeFailure: null,
    onRevokeClosed: noop,
    onLeave: landed,
    leaving: false,
    leaveFailure: null,
    onLeaveClosed: noop,
    ...overrides,
  }
}

/**
 * The Workspace danger zone's transfer row as the owner has it — the other
 * fixture Members offered as the new owner — with overrides.
 */
export function workspaceTransfer(
  overrides: Partial<WorkspaceTransfer> = {}
): WorkspaceTransfer {
  return {
    allowed: true,
    candidates: transferCandidates(memberFixtures, ownerFixture.user_id),
    pending: false,
    failure: null,
    transferredTo: null,
    onTransfer: landed,
    onDismissFailure: noop,
    ...overrides,
  }
}

/** The session's Workspaces as the switcher lists them. */
export const switcherWorkspaces: readonly WorkspaceOption[] =
  sessionFixture.workspaces.map(({ id, name, slug, role, plan }) => ({
    id,
    name,
    slug,
    role,
    plan,
  }))

/**
 * The palette's index as the owner of Ada's workspace would have it: the
 * pages, the switcher's live Projects, the other Workspace and the actions,
 * from the same `paletteCommands` the shell runs.
 */
export const paletteSample: readonly PaletteCommand[] = paletteCommands({
  workspaces: sessionFixture.workspaces,
  workspace: sessionFixture.workspaces[0] ?? null,
  projects: projectRecordFixtures
    .filter((project) => project.state === "active")
    .map(({ id, name }) => ({ id, name })),
})

/** Two recent picks, as the palette lists them first. */
export const paletteRecentSample: readonly PaletteCommand[] = paletteSample
  .filter(
    (command) => command.label === "Members" || command.kind === "project"
  )
  .slice(0, 2)

/** The sessions list's writes, every one a no-op, with overrides. */
export function sessionsActions(
  overrides: Partial<SessionsActions> = {}
): SessionsActions {
  return {
    revokingId: null,
    errors: {},
    onRevoke: noop,
    onSignOutHere: noop,
    signingOutHere: false,
    onSignOutEverywhere: landed,
    signingOutEverywhere: false,
    everywhereFailure: null,
    onEverywhereClosed: noop,
    onRetry: noop,
    ...overrides,
  }
}

/** The audit log's reads and filters, every one a no-op. */
export const auditLogActions = {
  onFilter: noop,
  onRetry: noop,
  onLoadMore: noop,
}

const SAM = memberFixtures.find((member) => member.user_id !== ADA_USER_ID)

/**
 * A week of Ada's workspace as `GET …/audit-events` sends it, newest first:
 * a person, a service token and the system each acting once at least.
 */
export const auditEventSamples: readonly AuditEventEntry[] = [
  {
    id: "evt_01j9xk3m4np6q7r8s9t0v1w2x7",
    workspace_id: ADA_WORKSPACE_ID,
    event: "workspace.plan_changed",
    actor: { type: "system", id: null, display_name: "Billing" },
    payload: { from_plan: "free", to_plan: "pro" },
    created_at: "2026-09-23T09:10:00.000Z",
  },
  {
    id: "evt_01j9xk3m4np6q7r8s9t0v1w2x6",
    workspace_id: ADA_WORKSPACE_ID,
    event: "project.archived",
    actor: {
      type: "service_token",
      id: "key_01j9xk3m4np6q7r8s9t0v1w2x3",
      display_name: "Build pipeline",
    },
    payload: { name: "Legacy billing" },
    created_at: "2026-09-22T12:00:00.000Z",
  },
  {
    id: "evt_01j9xk3m4np6q7r8s9t0v1w2x5",
    workspace_id: ADA_WORKSPACE_ID,
    event: "member.role_changed",
    actor: { type: "user", id: ADA_USER_ID, display_name: "Ada Okafor" },
    payload: {
      user_id: SAM?.user_id ?? "",
      from_role: "member",
      to_role: "admin",
    },
    created_at: "2026-09-22T10:00:00.000Z",
  },
  {
    id: "evt_01j9xk3m4np6q7r8s9t0v1w2x4",
    workspace_id: ADA_WORKSPACE_ID,
    event: "project.created",
    actor: { type: "user", id: ADA_USER_ID, display_name: "Ada Okafor" },
    payload: { name: "Checkout v2" },
    created_at: "2026-09-22T09:00:00.000Z",
  },
  {
    id: "evt_01j9xk3m4np6q7r8s9t0v1w2x3",
    workspace_id: ADA_WORKSPACE_ID,
    event: "member.invited",
    actor: { type: "user", id: ADA_USER_ID, display_name: "Ada Okafor" },
    payload: { role: "member" },
    created_at: "2026-09-21T09:00:00.000Z",
  },
]
