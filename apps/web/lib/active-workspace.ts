import type { SessionEnvelope } from "@acme/shared"

/** One Workspace as the session envelope carries it, with the caller's role. */
export type SessionWorkspace = SessionEnvelope["workspaces"][number]

/**
 * The Workspace the shell is in (architecture 05 § The session): the one the
 * User last chose while they are still a Member of it, else the first the
 * envelope lists. `null` only for a User who belongs to no Workspace at all —
 * possible once the last one they owned is deleted — whose pages say so
 * rather than failing.
 *
 * Pure, so the `(app)` layout, a page's server read and the client provider
 * all resolve the same context from the same envelope.
 */
export function activeWorkspace(
  session: Pick<SessionEnvelope, "preferences" | "workspaces">
): SessionWorkspace | null {
  const { last_workspace_id } = session.preferences
  return (
    session.workspaces.find(
      (workspace) => workspace.id === last_workspace_id
    ) ??
    session.workspaces[0] ??
    null
  )
}
