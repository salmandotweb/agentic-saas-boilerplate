import "server-only"

import type { Project } from "@acme/shared"
import {
  MAX_PAGE_SIZE,
  onboardingFacts,
  type OnboardingFacts,
} from "@acme/shared/constants"
import { cache } from "react"

import { readInvitations, readMembers } from "@/features/members/read"
import type { SessionWorkspace } from "@/lib/active-workspace"
import { apiPage, type CursorPage } from "@/lib/api"
import { roleAllows } from "@/lib/roles"
import { withSession } from "@/lib/session"

/**
 * The dashboard's reads, each with the session forwarded (`withSession`), so
 * a session that ended mid-visit lands on sign-in. The Members and the
 * active Projects are read once per request (`cache`), however many panels
 * ask.
 */

/** Every Member of the Workspace: the head count and the owner's name. */
export const readWorkspaceMembers = cache((workspaceId: string) =>
  withSession((init) => readMembers(workspaceId, init))
)

/**
 * The Workspace's active Projects, newest first, one page of the largest
 * size: the recent ones the dashboard lists, and a count that says "or
 * more" once the page is full (`has_more`).
 */
export const readActiveProjects = cache(
  (workspaceId: string): Promise<CursorPage<Project>> =>
    withSession((init) =>
      apiPage<Project>(`/workspaces/${workspaceId}/projects`, {
        ...init,
        limit: MAX_PAGE_SIZE,
      })
    )
)

/**
 * The onboarding card's inputs (scope 08): the Members — any Member may read
 * them — for the owner's name and the head count; for `admin` and above, who
 * alone may read them, the invitations, of which the pending ones count
 * (`onboardingFacts`); and whether the Workspace has a Project, an archived
 * one included — asked only when no active one answers it already.
 */
export async function readOnboarding(
  workspace: Pick<SessionWorkspace, "id" | "role">
): Promise<OnboardingFacts & { projects: number }> {
  const [members, invitations, active] = await Promise.all([
    readWorkspaceMembers(workspace.id),
    roleAllows(workspace.role, "manageMembers")
      ? withSession((init) => readInvitations(workspace.id, init))
      : Promise.resolve(null),
    readActiveProjects(workspace.id),
  ])
  const projects =
    active.data.length > 0
      ? active.data.length
      : (
          await withSession((init) =>
            apiPage<Project>(`/workspaces/${workspace.id}/projects`, {
              ...init,
              query: { include_archived: true },
              limit: 1,
            })
          )
        ).data.length
  return { ...onboardingFacts(members, invitations), projects }
}
