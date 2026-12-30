import type { MemberRole } from "../../database/schema/enums.js"
import type { Actor } from "../auth/actor.js"

/**
 * Who is acting on which Workspace. Built once per request by `AccessGuard`
 * from the credential and the path's `:workspaceId` or item id — never from the
 * body — and read by services through `workspace()`.
 *
 * Services take no workspace id as a parameter. That is the point: a query
 * cannot forget to scope itself if the scope is not something the caller
 * passes in.
 */
export interface WorkspaceContext {
  requestId: string
  actor: Actor
  workspaceId: string
  /** The Project the scoping item hangs off, where it has one. */
  projectId?: string | undefined
  role: MemberRole
}
