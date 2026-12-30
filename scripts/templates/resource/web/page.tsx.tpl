import { MAX_PAGE_SIZE } from "@acme/shared/constants"
import type { __Pascal__ } from "@acme/shared/schemas"
import { PageHeader } from "@acme/ui/components/page-header"
import type { Metadata } from "next"

import { NoWorkspace } from "@/components/no-workspace"
import { __Pascal__List } from "@/features/__kebabs__/components/__kebab__-list"
import { New__Pascal__ } from "@/features/__kebabs__/components/new-__kebab__"
import { activeWorkspace } from "@/lib/active-workspace"
import { apiAll } from "@/lib/api"
import { roleAllows } from "@/lib/roles"
import { requireSession, withSession } from "@/lib/session"

export const metadata: Metadata = { title: "__Humans__" }

/**
 * The active Workspace's __humans__, from `GET
 * /workspaces/:workspaceId/__kebabs__`, newest first. `+ New __human__` is
 * the page's primary action for `member` and above: in the header while
 * there are some, and in the empty list when there are none.
 */
export default async function __Pascals__Page() {
  const workspace = activeWorkspace(await requireSession())
  if (!workspace) return <NoWorkspace />

  const listed = await withSession((init) =>
    apiAll<__Pascal__>(`/workspaces/${workspace.id}/__kebabs__`, {
      ...init,
      limit: MAX_PAGE_SIZE,
    })
  )
  const __camels__ = listed.data

  const create = roleAllows(workspace.role, "edit__Pascals__") ? (
    <New__Pascal__ workspaceId={workspace.id} />
  ) : undefined

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow={workspace.name}
        title="__Humans__"
        description="The __humans__ in this workspace, newest first."
        actions={__camels__.length > 0 ? create : undefined}
      />
      <__Pascal__List __camels__={__camels__} createAction={create} />
    </div>
  )
}
